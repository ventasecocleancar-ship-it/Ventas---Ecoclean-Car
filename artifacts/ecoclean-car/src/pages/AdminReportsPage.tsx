import { useEffect, useState, type ChangeEvent } from "react";
import { ArrowDownToLine, BarChart3, Check, FileSpreadsheet, Save, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  getBranches,
  getManagementReport,
  saveMonthlyStaffFinance,
  type Branch,
  type ManagementReport,
} from "@workspace/api-client-react";

type ReportData = ManagementReport;
type ImportedService = { name: string; description: string; category: string; priceSmall: number; priceMedium: number; priceLarge: number };
type ImportedSale = { rowNumber: number; date: string; plate: string; vehicleSize: string; services: string[]; subtotal: number; discount: number; gross: number };
type ImportPreview = { services: ImportedService[]; sales: ImportedSale[]; parameters: Record<string, number>; fileName: string };

const money = (amount: number) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(amount);
const shortMoney = (amount: number) => amount >= 1_000_000
  ? `$${(amount / 1_000_000).toLocaleString("es-CL", { maximumFractionDigits: 1 })}M`
  : money(amount);
const grossBreakEvenIncludingVat = (netAmount: number, ivaRate: number) =>
  Math.ceil((netAmount * (1 + ivaRate)) / 1_000) * 1_000;
const monthNow = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Santiago", year: "numeric", month: "2-digit",
}).format(new Date());
const defaults = {
  ivaRate: 0.19, breakEvenNet: 6_760_211, bonusFloorGross: 8_000_000, baseTargetGross: 8_500_000,
  highTargetGross: 10_000_000, workerBonusRate: 0.14, supervisorBonusRate: 0.14, employerFactor: 1.28,
  worker1Salary: 553_000, worker2Salary: 553_000, supervisorSalary: 650_000,
  noComplaintsBonus: 15_000, attendanceBonus: 15_000,
  rentUfAmount: 28.56, rentUfValueClp: 40_266, rentTier1Net: 6_000_000, rentTier2Net: 8_000_000,
  rentRateTier1: 0, rentRateTier2: 0.05, rentRateTier3: 0.08,
  variableSuppliesRate: 0.08,
  managementCost: 1_875_000, commonExpenses: 200_000, suppliesCost: 500_000, electricityCost: 150_000,
};

function parseWorkbook(file: File): Promise<ImportPreview> {
  if (file.size > 10 * 1024 * 1024) return Promise.reject(new Error("El Excel supera el límite de 10 MB."));
  return file.arrayBuffer().then(async (buffer) => {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
    const sheet = workbook.Sheets["Tarifario y Parámetros"];
    if (!sheet) throw new Error("No encontramos la hoja “Tarifario y Parámetros”.");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true });
    const categories: Record<string, string> = { "Lavados Base": "LAVADO", "Adicionales": "ADICIONAL", "Especializados": "ESPECIALIZADO" };
    const services: ImportedService[] = rows.slice(4, 23).flatMap((row) => {
      const [rawCategory, rawName, small, medium, large] = row as unknown[];
      if (typeof rawName !== "string" || !rawName.trim() || rawName.trim().toLowerCase() === "ninguno") return [];
      const price = (value: unknown) => Number(value);
      if (![small, medium, large].every((value) => Number.isFinite(price(value)) && price(value) >= 0)) return [];
      return [{
        name: rawName.trim(),
        description: "",
        category: categories[String(rawCategory)] ?? "GENERAL",
        priceSmall: price(small), priceMedium: price(medium), priceLarge: price(large),
      }];
    });
    if (services.length < 10) throw new Error("La hoja de tarifas no tiene suficientes servicios válidos.");
    const cell = (address: string) => Number(sheet[address]?.v);
    const vat = cell("H5") || defaults.ivaRate;
    const employerFactor = cell("H18") || defaults.employerFactor;
    const worker1Salary = defaults.worker1Salary;
    const worker2Salary = defaults.worker2Salary;
    const supervisorSalary = defaults.supervisorSalary;
    const managementCost = (cell("C32") || 1_500_000) * (cell("D32") || 1.25);
    const commonExpenses = cell("E34") || 200_000;
    const suppliesCost = cell("E35") || 500_000;
    const electricityCost = cell("E36") || 150_000;
    const otherOperatingCosts = commonExpenses + suppliesCost + electricityCost;
    const rentUfAmount = cell("H29") || defaults.rentUfAmount;
    const rentUfValueClp = cell("H30") || defaults.rentUfValueClp;
    const fixedCosts = worker1Salary * employerFactor + worker2Salary * employerFactor + supervisorSalary * employerFactor
      + managementCost + Math.round(rentUfAmount * rentUfValueClp) + otherOperatingCosts;
    const floorGross = defaults.bonusFloorGross;
    const bonusExtras = ((cell("H24") || defaults.noComplaintsBonus) + (cell("H25") || defaults.attendanceBonus)) * 3 * employerFactor;
    const breakEvenNet = Math.round((fixedCosts + bonusExtras) / (1 - defaults.rentRateTier2));
    const salesSheet = workbook.Sheets["Registro Diario"];
    const salesRows = salesSheet ? XLSX.utils.sheet_to_json<unknown[]>(salesSheet, { header: 1, raw: true, defval: null }) : [];
    const dateIso = (value: unknown) => {
      if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate(), 12)).toISOString();
      }
      if (typeof value === "number") {
        const parsed = XLSX.SSF.parse_date_code(value);
        if (parsed) return new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d, parsed.H || 12, parsed.M, parsed.S)).toISOString();
      }
      return null;
    };
    const vehicleSize = (value: unknown) => ({ "pequeño": "PEQUENO", "mediano": "MEDIANO", "grande": "GRANDE" } as Record<string, string>)[String(value ?? "").trim().toLowerCase()];
    const servicePriceByName = new Map(services.map((service) => [service.name.toLocaleLowerCase(), service]));
    const sales: ImportedSale[] = salesRows.slice(4, 150).flatMap((row, offset) => {
      const cells = row as unknown[];
      const date = dateIso(cells[0]);
      const plate = typeof cells[1] === "string" ? cells[1].trim() : "";
      const size = vehicleSize(cells[2]);
      const serviceNames = cells.slice(3, 6).filter((name): name is string =>
        typeof name === "string" && name.trim().length > 0 && name.trim().toLowerCase() !== "ninguno"
      ).map((name) => name.trim());
      const priceKey = size === "PEQUENO" ? "priceSmall" : size === "GRANDE" ? "priceLarge" : "priceMedium";
      const calculatedSubtotal = serviceNames.reduce((total, name) => total + Number(servicePriceByName.get(name.toLocaleLowerCase())?.[priceKey] ?? 0), 0);
      const discount = Number(cells[10]);
      const subtotal = Number(cells[9]) > 0 ? Number(cells[9]) : calculatedSubtotal;
      const gross = Number(cells[11]) > 0 ? Number(cells[11]) : Math.max(0, subtotal - discount);
      if (!date || !plate || !size || !serviceNames.length || ![subtotal, discount, gross].every(Number.isFinite) || gross <= 0) return [];
      if (serviceNames.some((name) => !servicePriceByName.has(name.toLocaleLowerCase()))) {
        throw new Error("Una venta usa un servicio que no aparece en la hoja de tarifas.");
      }
      return [{ rowNumber: offset + 5, date, plate, vehicleSize: size, services: serviceNames, subtotal, discount, gross }];
    });
    return {
      fileName: file.name,
      services,
      sales,
      parameters: {
        ...defaults,
        ivaRate: vat,
        breakEvenNet,
        bonusFloorGross: floorGross,
        baseTargetGross: cell("H10") || defaults.baseTargetGross,
        highTargetGross: cell("H11") || defaults.highTargetGross,
        workerBonusRate: cell("H14") || defaults.workerBonusRate,
        supervisorBonusRate: cell("H16") || defaults.supervisorBonusRate,
        employerFactor,
        worker1Salary, worker2Salary, supervisorSalary,
        noComplaintsBonus: cell("H24") || defaults.noComplaintsBonus,
        attendanceBonus: cell("H25") || defaults.attendanceBonus,
        rentUfAmount,
        rentUfValueClp,
        rentTier1Net: defaults.rentTier1Net,
        rentTier2Net: defaults.rentTier2Net,
        rentRateTier1: Number(sheet.H32?.v ?? defaults.rentRateTier1),
        rentRateTier2: Number(sheet.H33?.v ?? defaults.rentRateTier2),
        rentRateTier3: Number(sheet.H34?.v ?? defaults.rentRateTier3),
        variableSuppliesRate: Number(sheet.H19?.v ?? defaults.variableSuppliesRate),
        managementCost,
        commonExpenses,
        suppliesCost,
        electricityCost,
      },
    };
  });
}

export function AdminReportsPage() {
  const [data, setData] = useState<ReportData | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState(1);
  const [selectedMonth, setSelectedMonth] = useState(monthNow);
  const [staffDraft, setStaffDraft] = useState<ReportData["staff"]>([]);
  const [ufValueClp, setUfValueClp] = useState(defaults.rentUfValueClp);
  const [rentEnabled, setRentEnabled] = useState(false);
  const [branchCosts, setBranchCosts] = useState({
    managementCost: defaults.managementCost,
    commonExpenses: defaults.commonExpenses,
    suppliesCost: defaults.suppliesCost,
    electricityCost: defaults.electricityCost,
  });
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = async (selectedBranch = branchId, month = selectedMonth) => {
    setLoading(true);
    setError("");
    try {
      const [branchRows, report] = await Promise.all([
        branches.length ? Promise.resolve(branches) : getBranches(),
        getManagementReport({ branchId: selectedBranch, month }),
      ]);
      setBranches(branchRows);
      setData(report);
      setStaffDraft(report.staff);
      setUfValueClp(report.finance.ufValueClp);
      setRentEnabled(report.finance.rentEnabled);
      setBranchCosts({
        managementCost: report.finance.managementCost,
        commonExpenses: report.finance.commonExpenses,
        suppliesCost: report.finance.suppliesCost,
        electricityCost: report.finance.electricityCost,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cargar el reporte de administración.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void refresh(branchId, selectedMonth); }, [branchId, selectedMonth]);

  const metrics = data?.metrics;
  const salesGoal = metrics ? Math.max(0, metrics.bonusFloorGross - 1) : 7_999_999;
  const amountToSalesGoal = metrics ? Math.max(0, salesGoal - metrics.gross) : salesGoal;
  const amountToBonusFloor = metrics ? Math.max(0, metrics.bonusFloorGross - metrics.gross) : 8_000_000;
  const salesGoalProgress = metrics && salesGoal > 0
    ? Math.min(100, metrics.gross / salesGoal * 100)
    : 0;
  const salesTargetChart = metrics ? [
    { label: "Venta actual", amount: metrics.gross },
    { label: "Equilibrio con IVA", amount: metrics.breakEvenGross },
    { label: "Meta previa", amount: salesGoal },
    { label: "Meta base", amount: metrics.baseTargetGross },
    { label: "Meta alta", amount: metrics.highTargetGross },
  ] : [];
  const hasUnsavedChanges = Boolean(data && (
    ufValueClp !== data.finance.ufValueClp ||
    rentEnabled !== data.finance.rentEnabled ||
    branchCosts.managementCost !== data.finance.managementCost ||
    branchCosts.commonExpenses !== data.finance.commonExpenses ||
    branchCosts.suppliesCost !== data.finance.suppliesCost ||
    branchCosts.electricityCost !== data.finance.electricityCost ||
    staffDraft.length !== data.staff.length ||
    staffDraft.some((person) => {
      const saved = data.staff.find((item) => item.userId === person.userId);
      return !saved || person.baseSalary !== saved.baseSalary || person.absences !== saved.absences ||
        person.complaints !== saved.complaints || person.reviewed !== saved.reviewed;
    })
  ));
  const confirmReportSwitch = () => !hasUnsavedChanges ||
    window.confirm("Hay cambios sin guardar. ¿Descartarlos y cambiar el reporte?");
  const switchBranch = (nextBranchId: number) => {
    if (confirmReportSwitch()) setBranchId(nextBranchId);
  };
  const switchMonth = (nextMonth: string) => {
    if (confirmReportSwitch()) setSelectedMonth(nextMonth);
  };
  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setError(""); setMessage(""); setPreview(null);
    if (!file) return;
    try { setPreview(await parseWorkbook(file)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo leer el Excel."); }
    event.target.value = "";
  }
  async function applyImport() {
    if (!preview) return;
    if (hasUnsavedChanges && !window.confirm("Tienes cambios mensuales sin guardar. ¿Descartarlos y aplicar el Excel?")) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/reports/import", {
        method: "PUT", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ services: preview.services, sales: preview.sales, parameters: preview.parameters }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "No se pudo aplicar la importación.");
      setPreview(null);
      setMessage(`Excel aplicado: ${result.importedServices} precios y parámetros, ${result.importedSales} ventas nuevas. ${result.duplicateSales} duplicadas omitidas; las órdenes existentes quedaron intactas.`);
      await refresh(branchId, selectedMonth);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo aplicar la importación."); }
    finally { setSaving(false); }
  }
  async function saveMonthlyControl() {
    if (!data) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const result = await saveMonthlyStaffFinance({
        branchId: data.branchId,
        month: data.month,
        ufValueClp,
        rentEnabled,
        ...branchCosts,
        staff: staffDraft.map(({ userId, baseSalary, absences, complaints, reviewed }) => ({
          userId, baseSalary, absences, complaints, reviewed,
        })),
      });
      setMessage(`Control guardado para ${result.savedStaff} colaboradores de ${data.branchName}.`);
      await refresh(branchId, selectedMonth);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el control mensual.");
    } finally {
      setSaving(false);
    }
  }
  function updateStaff(userId: string, patch: Partial<ReportData["staff"][number]>) {
    setStaffDraft((current) => current.map((person) => person.userId === userId ? { ...person, ...patch } : person));
  }
  async function exportWorkbook() {
    if (!data) return;
    const XLSX = await import("xlsx");
    const summary = [
      ["Mes", data.month], ["Ventas brutas", metrics?.gross ?? 0], ["Ventas netas", metrics?.net ?? 0],
      ["IVA", metrics?.vat ?? 0], ["Descuentos", metrics?.discounts ?? 0], ["Autos pagados", metrics?.orders ?? 0],
      ["Ticket promedio", metrics?.averageTicket ?? 0],
      ["Punto de equilibrio neto", metrics?.breakEvenNet ?? 0],
      ["Punto de equilibrio con IVA incluido", metrics?.breakEvenGross ?? 0],
      ["Meta previa al primer bono", metrics ? Math.max(0, metrics.bonusFloorGross - 1) : 7_999_999],
      ["Falta para meta previa", metrics ? Math.max(0, metrics.bonusFloorGross - 1 - metrics.gross) : 7_999_999],
      ["Falta para activar bono", metrics ? Math.max(0, metrics.bonusFloorGross - metrics.gross) : 8_000_000],
      ["Bono ventas líquido estimado por persona", metrics?.bonusEach ?? 0], ["Promedio minutos", metrics?.averageMinutes ?? 0],
      ["Órdenes dentro del tiempo", metrics?.onTimeOrders ?? 0],
      ["Bono estimado supervisor", metrics?.supervisorBonusEach ?? 0],
      ["Sucursal", data.branchName],
      ["Arriendo base", data.finance.rentBase],
      ["Arriendo variable", data.finance.rentVariable],
      ["Costo empresa en remuneraciones", data.finance.payrollCompanyCost],
      ["Insumos variables", data.finance.variableSuppliesCost],
      ["Otros costos fijos", data.finance.otherFixedCosts],
      ["Resultado operacional estimado", data.finance.estimatedOperatingResult],
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summary), "Resumen mensual");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data.rows), "Registro diario");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data.staff.map((person) => ({
      Colaborador: person.displayName, Cargo: person.role, "Sueldo base líquido": person.baseSalary,
      Ausencias: person.absences, Reclamos: person.complaints, "Mes revisado": person.reviewed ? "Sí" : "No",
      "Bono ventas líquido": person.salesBonus, "Bono asistencia": person.attendanceBonus,
      "Bono sin reclamos": person.noComplaintsBonus, "Total líquido estimado": person.totalLiquid,
      "Costo empresa": person.companyCost,
    }))), "Sueldos y bonos");
    XLSX.writeFile(workbook, `EcoClean_${data.month}_gestion.xlsx`);
  }

  return <div className="page-in">
    <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.17em] text-[#668279]"><span className="h-1.5 w-1.5 rounded-full bg-[#f0bd3e]" /> Solo administrador · {data?.month ?? "Gestión mensual"}</div>
        <h1 className="display-font text-3xl font-bold tracking-[-.04em] text-[#173a32] sm:text-4xl">Gestión y resultados</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#71877e]">Ventas, arriendo, remuneraciones y tiempos reales por sucursal.</p></div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-[#668279]">Sucursal<select value={branchId} onChange={event => switchBranch(Number(event.target.value))} className="mt-1 block h-10 min-w-40 rounded-lg border border-[#ccd9d1] bg-white px-3 text-sm text-[#285c4d]">{branches.filter(branch => branch.active).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-[#668279]">Mes<input type="month" value={selectedMonth} onChange={event => switchMonth(event.target.value)} className="mt-1 block h-10 rounded-lg border border-[#ccd9d1] bg-white px-3 text-sm text-[#285c4d]" /></label>
        <Button onClick={exportWorkbook} disabled={!data || loading || hasUnsavedChanges} className="h-10 rounded-xl bg-[#1e6b58] font-bold text-white"><ArrowDownToLine size={16} className="mr-2" /> Exportar Excel</Button>
      </div>
    </div>
    {hasUnsavedChanges && <p className="mb-4 rounded-xl border border-[#e9d7a5] bg-[#fff8e5] p-3 text-xs font-semibold text-[#765b17]">Hay cambios sin guardar. Guárdalos antes de cambiar sucursal, mes o exportar.</p>}
    {error && <p role="alert" className="mb-4 rounded-xl border border-[#e8c7bc] bg-[#fff1eb] p-3 text-sm text-[#a64a30]">{error}</p>}
    {message && <p role="status" className="mb-4 rounded-xl border border-[#bdd7c6] bg-[#eef6ef] p-3 text-sm text-[#285c4d]"><Check size={16} className="mr-2 inline" />{message}</p>}
    {loading ? <p className="py-12 text-center text-sm text-[#789087]">Cargando resultados…</p> : metrics && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Venta bruta", money(metrics.gross), `${metrics.orders} órdenes pagadas`],
          ["Venta neta", money(metrics.net), `IVA: ${money(metrics.vat)}`],
          ["Descuentos", money(metrics.discounts), `Venta lista: ${money(metrics.listSales)}`],
          ["Ticket promedio", money(metrics.averageTicket), "Por orden pagada del mes"],
        ].map(([label, value, helper]) => <Card key={label} className="border-[#dfe2d8] bg-[#faf8f0]"><CardContent className="p-5"><p className="text-xs font-semibold text-[#71877e]">{label}</p><p className="display-font mt-2 text-2xl font-bold text-[#173a32]">{value}</p><p className="mt-1 text-[11px] text-[#789087]">{helper}</p></CardContent></Card>)}
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_1fr]">
        <Card className="border-[#dfe2d8] bg-[#faf8f0]">
          <CardHeader><CardTitle className="display-font text-lg text-[#173a32]">Arriendo y resultado de {data.branchName}</CardTitle><p className="text-xs text-[#789087]">El arriendo variable se calcula sobre toda la facturación neta mensual, según el tramo de ventas de esta sucursal.</p></CardHeader>
          <CardContent className="space-y-4">
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#e1e5dc] bg-white p-3 text-sm font-semibold text-[#355d50]"><input type="checkbox" checked={rentEnabled} onChange={event => setRentEnabled(event.target.checked)} className="h-4 w-4 accent-[#1e6b58]" />Este contrato de arriendo corresponde a esta sucursal</label>
            <label className="block text-xs font-semibold text-[#668279]">Valor de la UF para este mes (CLP)<input type="number" min="1" step="1" value={ufValueClp} onChange={event => setUfValueClp(Math.max(1, Number(event.target.value) || 1))} className="mt-1 h-10 w-full rounded-lg border border-[#ccd9d1] bg-white px-3 text-sm text-[#285c4d]" /></label>
            <div className="grid gap-2 sm:grid-cols-2">
              {([
                ["managementCost", "Costo empresa de gerencia"],
                ["commonExpenses", "Gastos comunes"],
                ["suppliesCost", "Insumos base"],
                ["electricityCost", "Luz"],
              ] as const).map(([key, label]) => <label key={key} className="text-xs font-semibold text-[#668279]">{label}<input type="number" min="0" step="1000" value={branchCosts[key]} onChange={event => setBranchCosts(current => ({ ...current, [key]: Math.max(0, Number(event.target.value) || 0) }))} className="mt-1 h-10 w-full rounded-lg border border-[#ccd9d1] bg-white px-3 text-sm text-[#285c4d]" /></label>)}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-white p-3"><p className="text-[11px] text-[#789087]">Arriendo fijo · 28,56 UF</p><strong className="mt-1 block text-lg text-[#173a32]">{money(data.finance.rentBase)}</strong></div>
              <div className="rounded-xl bg-white p-3"><p className="text-[11px] text-[#789087]">Arriendo variable · tramo actual {Math.round(data.finance.rentVariableRate * 100)}%</p><strong className="mt-1 block text-lg text-[#173a32]">{money(data.finance.rentVariable)}</strong></div>
              <div className="rounded-xl bg-[#e4efe9] p-3"><p className="text-[11px] text-[#668279]">Costo empresa en sueldos y bonos</p><strong className="mt-1 block text-lg text-[#173a32]">{money(data.finance.payrollCompanyCost)}</strong></div>
              <div className="rounded-xl bg-[#173a32] p-3 text-white"><p className="text-[11px] text-[#b6d0c5]">Resultado operacional estimado</p><strong className="mt-1 block text-lg">{money(data.finance.estimatedOperatingResult)}</strong></div>
              <div className="rounded-xl bg-white p-3"><p className="text-[11px] text-[#789087]">Insumos variables sobre excedente</p><strong className="mt-1 block text-lg text-[#173a32]">{money(data.finance.variableSuppliesCost)}</strong></div>
            </div>
            <div className="rounded-xl border border-[#dfe2d8] bg-white p-3">
              <p className="text-xs font-bold text-[#355d50]">Porcentaje extra de arriendo según ventas netas del mes</p>
              <div className="mt-2 grid gap-2 text-[11px] sm:grid-cols-3">
                <p className="rounded-lg bg-[#f4f6f0] p-2 text-[#668279]">Hasta {money(5_999_999)} <strong className="block text-sm text-[#173a32]">0%</strong></p>
                <p className="rounded-lg bg-[#f4f6f0] p-2 text-[#668279]">De {money(6_000_000)} a {money(8_000_000)} <strong className="block text-sm text-[#173a32]">5%</strong></p>
                <p className="rounded-lg bg-[#f4f6f0] p-2 text-[#668279]">Sobre {money(8_000_000)} <strong className="block text-sm text-[#173a32]">8%</strong></p>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-[#789087]">
                {data.finance.rentEnabled
                  ? `Aplicado este mes: ${money(metrics.net)} netos × ${Math.round(data.finance.rentVariableRate * 100)}% = ${money(data.finance.rentVariable)} de arriendo variable.`
                  : "El cálculo no está aplicado porque el contrato de arriendo está desactivado para esta sucursal."}
              </p>
            </div>
            {!rentEnabled && <p className="text-[11px] text-[#906d19]">El arriendo no está incluido en el resultado. Actívalo solo si este contrato corresponde a esta sucursal.</p>}
            <p className="text-[11px] text-[#8aa097]">El resultado resta arriendo, costo empresa de remuneraciones y costos fijos generales cargados desde el Excel. Es un control estimado, no una liquidación laboral oficial.</p>
          </CardContent>
        </Card>
        <Card className="border-[#dfe2d8] bg-[#faf8f0]">
          <CardHeader>
            <CardTitle className="display-font text-lg text-[#173a32]">Sueldos y bonos por colaborador</CardTitle>
            <p className="text-xs text-[#355d50]"><strong>Bases líquidas definidas:</strong> trabajador 1, $553.000; trabajador 2, $553.000; supervisor, $650.000. Los bonos se suman aparte a esas bases.</p>
            <p className="text-xs text-[#789087]">El bono de ventas se activa al llegar a $8.000.000 brutos. Su base es 14% del excedente neto por persona; el monto líquido aplica el factor 1,28 del Excel. Los bonos fijos se calculan al confirmar el mes. Aquí aparecen solo operadores y supervisores activos asignados a esta sucursal.</p>
          </CardHeader>
          <CardContent>
            {staffDraft.length === 0 ? <p className="rounded-xl border border-dashed border-[#cbd9cf] p-6 text-center text-sm text-[#789087]">No hay operadores ni supervisor activos asignados a esta sucursal.</p> : <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead><tr className="border-b border-[#dfe2d8] text-[#789087]"><th className="p-2">Colaborador</th><th className="p-2">Base líquida</th><th className="p-2">Ausencias</th><th className="p-2">Reclamos</th><th className="p-2">Revisado</th><th className="p-2 text-right">Bono venta líquido</th><th className="p-2 text-right">Bono fijo</th><th className="p-2 text-right">Total líquido</th></tr></thead>
                <tbody>{staffDraft.map((person) => {
                  const calculated = data.staff.find(item => item.userId === person.userId);
                  const attendanceBonus = person.reviewed && person.absences === 0 ? data.parameters.attendanceBonus : 0;
                  const noComplaintsBonus = person.reviewed && person.complaints === 0 ? data.parameters.noComplaintsBonus : 0;
                  const salesBonus = calculated?.salesBonus ?? 0;
                  return <tr key={person.userId} className="border-b border-[#eef0e8]">
                    <td className="p-2"><strong className="block text-[#355d50]">{person.displayName}</strong><span className="text-[10px] text-[#8aa097]">{person.role === "SUPERVISOR" ? "Supervisor" : "Trabajador"}</span></td>
                    <td className="p-2"><input aria-label={`Base líquida de ${person.displayName}`} type="number" min="0" step="1000" value={person.baseSalary} onChange={event => updateStaff(person.userId, { baseSalary: Math.max(0, Number(event.target.value) || 0) })} className="h-9 w-32 rounded-md border border-[#ccd9d1] bg-white px-2" /></td>
                    <td className="p-2"><input aria-label={`Ausencias de ${person.displayName}`} type="number" min="0" step="1" value={person.absences} onChange={event => updateStaff(person.userId, { absences: Math.max(0, Number(event.target.value) || 0) })} className="h-9 w-20 rounded-md border border-[#ccd9d1] bg-white px-2" /></td>
                    <td className="p-2"><input aria-label={`Reclamos de ${person.displayName}`} type="number" min="0" step="1" value={person.complaints} onChange={event => updateStaff(person.userId, { complaints: Math.max(0, Number(event.target.value) || 0) })} className="h-9 w-20 rounded-md border border-[#ccd9d1] bg-white px-2" /></td>
                    <td className="p-2"><input aria-label={`Confirmar el mes de ${person.displayName}`} type="checkbox" checked={person.reviewed} onChange={event => updateStaff(person.userId, { reviewed: event.target.checked })} className="h-4 w-4 accent-[#1e6b58]" /></td>
                    <td className="p-2 text-right">{money(salesBonus)}</td>
                    <td className="p-2 text-right">{money(attendanceBonus + noComplaintsBonus)}</td>
                    <td className="p-2 text-right font-bold text-[#173a32]">{money(person.baseSalary + salesBonus + attendanceBonus + noComplaintsBonus)}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-[#789087]">Sin marcar “Revisado”, no se asignan los bonos de asistencia ni cero reclamos.</p>
              <Button onClick={saveMonthlyControl} disabled={saving || loading} className="rounded-xl bg-[#1e6b58] font-bold text-white"><Save size={15} className="mr-2" />{saving ? "Guardando…" : "Guardar control del mes"}</Button>
            </div>
          </CardContent>
        </Card>
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[1.3fr_.7fr]">
        <Card className="border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font flex items-center gap-2 text-lg text-[#173a32]"><BarChart3 size={19} /> Resumen y bonos</CardTitle><p className="text-xs text-[#789087]">Venta bruta real frente al punto de equilibrio con IVA, la meta previa al primer bono y las metas comerciales del Excel.</p></CardHeader><CardContent>
          <div className="grid gap-4 lg:grid-cols-[1.35fr_.65fr]">
            <div className="h-[280px] min-w-0" role="img" aria-label={`Gráfico del mes: venta actual ${money(metrics.gross)}, punto de equilibrio con IVA ${money(metrics.breakEvenGross)}, meta previa ${money(salesGoal)}, meta base ${money(metrics.baseTargetGross)}, meta alta ${money(metrics.highTargetGross)}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesTargetChart} margin={{ top: 12, right: 12, left: 4, bottom: 8 }}>
                  <CartesianGrid stroke="#e5e9df" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "#668279", fontSize: 11 }} axisLine={{ stroke: "#ccd9d1" }} tickLine={false} />
                  <YAxis
                    width={62}
                    domain={[0, Math.max(10_000_000, metrics.gross) * 1.08]}
                    tickFormatter={(value: number) => shortMoney(value)}
                    tick={{ fill: "#789087", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value) => [money(Number(value)), "Venta bruta"]}
                    contentStyle={{ borderRadius: 12, borderColor: "#dfe2d8", fontSize: 12 }}
                    cursor={{ fill: "#e4efe9" }}
                  />
                  <Bar dataKey="amount" name="Venta bruta" radius={[6, 6, 0, 0]}>
                    {salesTargetChart.map((_, index) => <Cell key={index} fill={index === 0 ? "#44986D" : "#88C3A3"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-col justify-center rounded-2xl bg-[#173a32] p-5 text-white">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#b6d0c5]">Falta para la meta de venta</p>
              <strong className="display-font mt-2 text-3xl font-bold">{amountToSalesGoal ? money(amountToSalesGoal) : "Meta alcanzada"}</strong>
              <p className="mt-1 text-xs text-[#d5e4dc]">Meta: {money(salesGoal)}</p>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#45675a]"><div className="h-full rounded-full bg-[#ced14e] transition-[width]" style={{ width: `${salesGoalProgress}%` }} /></div>
              <p className="mt-4 text-xs leading-5 text-[#e4efe9]">
                {amountToBonusFloor > 0
                  ? `El primer bono se activa al llegar a ${money(metrics.bonusFloorGross)}. Faltan ${money(amountToBonusFloor)} para ese piso.`
                  : `Piso de bono alcanzado. Bono de ventas líquido estimado por persona: ${money(metrics.bonusEach)}.`}
              </p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 border-t border-[#e5e9df] pt-4 sm:grid-cols-2">
            <p className="rounded-xl bg-white p-3 text-xs text-[#355d50]">Venta neta: <strong>{money(metrics.net)}</strong> · Punto de equilibrio con IVA: <strong>{money(metrics.breakEvenGross)}</strong></p>
            <p className="rounded-xl bg-[#e4efe9] p-3 text-xs text-[#355d50]">Bono de ventas líquido estimado por colaborador: <strong>{money(metrics.bonusEach)}</strong>, antes de los bonos fijos de asistencia y cero reclamos.</p>
          </div>
          <p className="mt-3 text-[10px] text-[#8aa097]">El equilibrio incluye el costo empresa de 2 trabajadores y 1 supervisor, el arriendo y los costos generales; está convertido a venta bruta con IVA y redondeado al millar siguiente. Meta previa: $7.999.999; el primer bono se activa desde $8.000.000 brutos. Solo considera órdenes pagadas o entregadas de esta sucursal en el mes seleccionado.</p>
        </CardContent></Card>
        <Card className="border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font text-lg text-[#173a32]">Control de tiempos</CardTitle><p className="text-xs text-[#789087]">Servicios con tiempo estimado y duración registrada.</p></CardHeader><CardContent><div className="grid grid-cols-2 gap-3"><div className="rounded-xl bg-[#e4efe9] p-4"><p className="text-xs text-[#668279]">Promedio real</p><strong className="display-font mt-1 block text-2xl text-[#173a32]">{metrics.averageMinutes} min</strong></div><div className="rounded-xl bg-[#fff0c9] p-4"><p className="text-xs text-[#906d19]">Con tiempo definido</p><strong className="display-font mt-1 block text-2xl text-[#173a32]">{metrics.estimatedOrders}</strong></div></div><p className="mt-4 text-xs text-[#668279]">{metrics.onTimeOrders} servicios finalizaron dentro del tiempo estimado.</p></CardContent></Card>
      </div>
    </>}
    <Card className="mt-5 border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font flex items-center gap-2 text-lg text-[#173a32]"><FileSpreadsheet size={19} /> Conectar archivo Excel</CardTitle><p className="text-xs text-[#789087]">Importa tarifas, parámetros y ventas del registro diario. La vista previa aparece antes de guardar.</p></CardHeader><CardContent>
      <label className="inline-flex cursor-pointer items-center rounded-xl border border-[#cbdad0] bg-white px-4 py-2.5 text-sm font-bold text-[#285c4d] hover:bg-[#eef5ef]"><Upload size={16} className="mr-2" /> Seleccionar Excel<input type="file" accept=".xlsx,.xls" onChange={onFile} className="sr-only" /></label>
      {preview && <div className="mt-4 rounded-xl border border-[#dfe2d8] bg-white p-4"><p className="font-bold text-[#173a32]">{preview.fileName}</p><p className="mt-1 text-sm text-[#668279]">{preview.services.length} servicios y {preview.sales.length} ventas detectados · IVA {Math.round(preview.parameters.ivaRate * 100)}% · piso de bonos {money(preview.parameters.bonusFloorGross)} · punto de equilibrio con IVA {money(grossBreakEvenIncludingVat(preview.parameters.breakEvenNet, preview.parameters.ivaRate))}</p><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead><tr className="border-b text-[#789087]"><th className="py-2">Fecha</th><th>Patente</th><th>Servicios</th><th className="text-right">Subtotal</th><th className="text-right">Descuento</th><th className="text-right">Total</th></tr></thead><tbody>{preview.sales.slice(0, 5).map((sale) => <tr key={`${sale.rowNumber}-${sale.plate}`} className="border-b border-[#eef0e8] text-[#355d50]"><td className="py-2">{new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short" }).format(new Date(sale.date))}</td><td>{sale.plate}</td><td>{sale.services.join(" + ")}</td><td className="text-right">{money(sale.subtotal)}</td><td className="text-right">{money(sale.discount)}</td><td className="text-right font-bold">{money(sale.gross)}</td></tr>)}</tbody></table></div><p className="mt-2 text-xs text-[#789087]">Se agregarán ventas históricas que aún no estén cargadas y se actualizará el catálogo para órdenes futuras. Reimportar el mismo archivo no duplica ventas ni modifica órdenes existentes.</p><Button onClick={applyImport} disabled={saving} className="mt-4 rounded-xl bg-[#1e6b58] text-white">{saving ? "Aplicando…" : "Confirmar importación"}</Button></div>}
      <p className="mt-3 text-[11px] text-[#8aa097]">La exportación incluye el resumen mensual y el detalle de órdenes. Acceso restringido también desde el servidor.</p>
    </CardContent></Card>
  </div>;
}

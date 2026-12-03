import { useEffect, useState, type ChangeEvent } from "react";
import { ArrowDownToLine, BarChart3, Check, FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type ReportData = {
  month: string;
  parameters: typeof defaults;
  metrics: {
    gross: number; net: number; vat: number; discounts: number; listSales: number;
    orders: number; averageTicket: number; breakEvenNet: number; breakEvenProgress: number;
    bonusFloorGross: number; bonusFloorProgress: number; baseTargetGross: number;
    highTargetGross: number; bonusEach: number; estimatedOrders: number;
    supervisorBonusEach: number; averageMinutes: number; onTimeOrders: number;
  };
  rows: Array<Record<string, string | number | null>>;
};
type ImportedService = { name: string; description: string; category: string; priceSmall: number; priceMedium: number; priceLarge: number };
type ImportedSale = { rowNumber: number; date: string; plate: string; vehicleSize: string; services: string[]; subtotal: number; discount: number; gross: number };
type ImportPreview = { services: ImportedService[]; sales: ImportedSale[]; parameters: Record<string, number>; fileName: string };

const money = (amount: number) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(amount);
const defaults = {
  ivaRate: 0.19, breakEvenNet: 6_760_211, bonusFloorGross: 7_500_000, baseTargetGross: 8_500_000,
  highTargetGross: 10_000_000, workerBonusRate: 0.14, supervisorBonusRate: 0.14, employerFactor: 1.28,
  worker1Salary: 600_000, worker2Salary: 600_000, supervisorSalary: 700_000,
  noComplaintsBonus: 15_000, attendanceBonus: 15_000,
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
    const services: ImportedService[] = rows.slice(4, 22).flatMap((row) => {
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
    const worker1Salary = cell("H20") || defaults.worker1Salary;
    const worker2Salary = cell("H21") || defaults.worker2Salary;
    const supervisorSalary = cell("H22") || defaults.supervisorSalary;
    const fixedCosts = worker1Salary * employerFactor + worker2Salary * employerFactor + supervisorSalary * employerFactor
      + (cell("C30") || 1_500_000) * (cell("D30") || 1.25) + Math.round((cell("H29") || 28.56) * (cell("H30") || 40_266))
      + (cell("E32") || 200_000) + (cell("E33") || 500_000) + (cell("E34") || 150_000);
    const floorGross = cell("H8") || defaults.bonusFloorGross;
    const bonusExtras = ((cell("H24") || defaults.noComplaintsBonus) + (cell("H25") || defaults.attendanceBonus)) * 3 * employerFactor;
    const breakEvenNet = Math.round((fixedCosts + bonusExtras) / (1 - (cell("H33") || 0.05)));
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
      },
    };
  });
}

export function AdminReportsPage() {
  const [data, setData] = useState<ReportData | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = () => fetch("/api/reports/management", { credentials: "include" })
    .then(async (response) => {
      if (!response.ok) throw new Error("No se pudo cargar el reporte de administración.");
      return response.json() as Promise<ReportData>;
    }).then(setData).catch((reason: Error) => setError(reason.message)).finally(() => setLoading(false));
  useEffect(() => { void refresh(); }, []);

  const metrics = data?.metrics;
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
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo aplicar la importación."); }
    finally { setSaving(false); }
  }
  async function exportWorkbook() {
    if (!data) return;
    const XLSX = await import("xlsx");
    const summary = [
      ["Mes", data.month], ["Ventas brutas", metrics?.gross ?? 0], ["Ventas netas", metrics?.net ?? 0],
      ["IVA", metrics?.vat ?? 0], ["Descuentos", metrics?.discounts ?? 0], ["Autos pagados", metrics?.orders ?? 0],
      ["Ticket promedio", metrics?.averageTicket ?? 0], ["Punto de equilibrio neto", metrics?.breakEvenNet ?? 0],
      ["Bono estimado por persona", metrics?.bonusEach ?? 0], ["Promedio minutos", metrics?.averageMinutes ?? 0],
      ["Órdenes dentro del tiempo", metrics?.onTimeOrders ?? 0],
      ["Bono estimado supervisor", metrics?.supervisorBonusEach ?? 0],
      ["Sueldo base trabajador 1", data.parameters.worker1Salary],
      ["Sueldo base trabajador 2", data.parameters.worker2Salary],
      ["Sueldo base supervisor", data.parameters.supervisorSalary],
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summary), "Resumen mensual");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data.rows), "Registro diario");
    XLSX.writeFile(workbook, `EcoClean_${data.month}_gestion.xlsx`);
  }

  return <div className="page-in">
    <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.17em] text-[#668279]"><span className="h-1.5 w-1.5 rounded-full bg-[#f0bd3e]" /> Solo administrador · {data?.month ?? "Gestión mensual"}</div>
        <h1 className="display-font text-3xl font-bold tracking-[-.04em] text-[#173a32] sm:text-4xl">Gestión y resultados</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#71877e]">Ventas, descuentos, metas y tiempos reales. Las cifras se recalculan desde las órdenes del sistema.</p></div>
      <Button onClick={exportWorkbook} disabled={!data} className="rounded-xl bg-[#1e6b58] font-bold text-white"><ArrowDownToLine size={16} className="mr-2" /> Exportar Excel</Button>
    </div>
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
      <Card className="mt-5 border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font text-lg text-[#173a32]">Estimación de bonos y sueldos</CardTitle><p className="text-xs text-[#789087]">Montos mensuales configurados desde el Excel; el bono fijo depende de reclamos e inasistencias registrados.</p></CardHeader><CardContent><div className="grid gap-3 sm:grid-cols-3">
        {[
          ["Trabajador 1", data.parameters.worker1Salary, metrics.bonusEach],
          ["Trabajador 2", data.parameters.worker2Salary, metrics.bonusEach],
          ["Supervisor", data.parameters.supervisorSalary, metrics.supervisorBonusEach],
        ].map(([role, salary, bonus]) => <div key={role} className="rounded-xl border border-[#e1e5dc] bg-white p-4"><p className="text-xs font-semibold text-[#668279]">{role}</p><p className="display-font mt-1 text-xl font-bold text-[#173a32]">{money(Number(salary))}</p><p className="mt-2 text-[11px] text-[#789087]">Base líquida mensual</p><p className="mt-2 border-t border-[#e7e8df] pt-2 text-[11px] text-[#668279]">Bono ventas estimado: {money(Number(bonus))}</p><p className="mt-1 text-[11px] text-[#668279]">Hasta {money(data.parameters.noComplaintsBonus + data.parameters.attendanceBonus)} en bonos fijos</p></div>)}
      </div><p className="mt-3 text-[11px] text-[#8aa097]">El bono por ventas se estima sobre el excedente neto del piso mensual. Los bonos fijos no se suman automáticamente a una liquidación porque aún no hay registro de reclamos/inasistencias.</p></CardContent></Card>
      <div className="mt-5 grid gap-5 xl:grid-cols-[1.3fr_.7fr]">
        <Card className="border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font flex items-center gap-2 text-lg text-[#173a32]"><BarChart3 size={19} /> Avance financiero</CardTitle></CardHeader><CardContent className="space-y-5">
          {[["Punto de equilibrio neto", metrics.net, metrics.breakEvenNet], ["Piso de activación de bonos", metrics.gross, metrics.bonusFloorGross], ["Meta base", metrics.gross, metrics.baseTargetGross], ["Meta alta", metrics.gross, metrics.highTargetGross]].map(([label, current, target]) => {
            const percent = target ? Math.min(100, Number(current) / Number(target) * 100) : 0;
            return <div key={label}><div className="mb-2 flex justify-between gap-3 text-xs"><span className="font-semibold text-[#355d50]">{label}</span><span className="text-[#789087]">{money(Number(current))} / {money(Number(target))}</span></div><div className="h-2 overflow-hidden rounded-full bg-[#e5e9df]"><div className="h-full rounded-full bg-[#4d9d7b]" style={{ width: `${percent}%` }} /></div></div>;
          })}
          <p className="rounded-xl bg-[#e4efe9] p-3 text-xs text-[#355d50]">Bono de ventas estimado por persona: <strong>{money(metrics.bonusEach)}</strong> antes de considerar reclamos e inasistencias.</p>
        </CardContent></Card>
        <Card className="border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font text-lg text-[#173a32]">Control de tiempos</CardTitle><p className="text-xs text-[#789087]">Servicios con tiempo estimado y duración registrada.</p></CardHeader><CardContent><div className="grid grid-cols-2 gap-3"><div className="rounded-xl bg-[#e4efe9] p-4"><p className="text-xs text-[#668279]">Promedio real</p><strong className="display-font mt-1 block text-2xl text-[#173a32]">{metrics.averageMinutes} min</strong></div><div className="rounded-xl bg-[#fff0c9] p-4"><p className="text-xs text-[#906d19]">Con tiempo definido</p><strong className="display-font mt-1 block text-2xl text-[#173a32]">{metrics.estimatedOrders}</strong></div></div><p className="mt-4 text-xs text-[#668279]">{metrics.onTimeOrders} servicios finalizaron dentro del tiempo estimado.</p></CardContent></Card>
      </div>
    </>}
    <Card className="mt-5 border-[#dfe2d8] bg-[#faf8f0]"><CardHeader><CardTitle className="display-font flex items-center gap-2 text-lg text-[#173a32]"><FileSpreadsheet size={19} /> Conectar archivo Excel</CardTitle><p className="text-xs text-[#789087]">Importa tarifas, parámetros y ventas del registro diario. La vista previa aparece antes de guardar.</p></CardHeader><CardContent>
      <label className="inline-flex cursor-pointer items-center rounded-xl border border-[#cbdad0] bg-white px-4 py-2.5 text-sm font-bold text-[#285c4d] hover:bg-[#eef5ef]"><Upload size={16} className="mr-2" /> Seleccionar Excel<input type="file" accept=".xlsx,.xls" onChange={onFile} className="sr-only" /></label>
      {preview && <div className="mt-4 rounded-xl border border-[#dfe2d8] bg-white p-4"><p className="font-bold text-[#173a32]">{preview.fileName}</p><p className="mt-1 text-sm text-[#668279]">{preview.services.length} servicios y {preview.sales.length} ventas detectados · IVA {Math.round(preview.parameters.ivaRate * 100)}% · piso de bonos {money(preview.parameters.bonusFloorGross)} · punto de equilibrio neto {money(preview.parameters.breakEvenNet)}</p><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead><tr className="border-b text-[#789087]"><th className="py-2">Fecha</th><th>Patente</th><th>Servicios</th><th className="text-right">Subtotal</th><th className="text-right">Descuento</th><th className="text-right">Total</th></tr></thead><tbody>{preview.sales.slice(0, 5).map((sale) => <tr key={`${sale.rowNumber}-${sale.plate}`} className="border-b border-[#eef0e8] text-[#355d50]"><td className="py-2">{new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short" }).format(new Date(sale.date))}</td><td>{sale.plate}</td><td>{sale.services.join(" + ")}</td><td className="text-right">{money(sale.subtotal)}</td><td className="text-right">{money(sale.discount)}</td><td className="text-right font-bold">{money(sale.gross)}</td></tr>)}</tbody></table></div><p className="mt-2 text-xs text-[#789087]">Se agregarán ventas históricas que aún no estén cargadas y se actualizará el catálogo para órdenes futuras. Reimportar el mismo archivo no duplica ventas ni modifica órdenes existentes.</p><Button onClick={applyImport} disabled={saving} className="mt-4 rounded-xl bg-[#1e6b58] text-white">{saving ? "Aplicando…" : "Confirmar importación"}</Button></div>}
      <p className="mt-3 text-[11px] text-[#8aa097]">La exportación incluye el resumen mensual y el detalle de órdenes. Acceso restringido también desde el servidor.</p>
    </CardContent></Card>
  </div>;
}

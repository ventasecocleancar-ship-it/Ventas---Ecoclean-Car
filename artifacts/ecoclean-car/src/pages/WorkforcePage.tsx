import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Clock3, DoorClosed, DoorOpen, History, RefreshCw, UsersRound } from 'lucide-react';
import {
  type OperationalShift, UserRole,
  getGetBranchesQueryKey, getGetWorkforceHistoryQueryKey, getGetWorkforceQueryKey,
  useCloseBranchShift, useGetBranches, useGetBranchSettings, useGetCurrentUser, useGetWorkforce, useGetWorkforceHistory, useOpenBranchShift,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';

function errorMessage(err: unknown, fallback: string) {
  const e = err as { data?: unknown; message?: string } | null;
  const d = e?.data as Record<string, unknown> | string | undefined;
  if (typeof d === 'string' && d.trim()) return d;
  if (d && typeof d === 'object') for (const k of ['error', 'message', 'detail']) if (typeof d[k] === 'string' && (d[k] as string).trim()) return d[k] as string;
  if (e?.message) return e.message.replace(/^HTTP \d+[^:]*:\s*/, '');
  return fallback;
}

const dt = (v: string) => new Intl.DateTimeFormat('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(v));
const duration = (a: string, b: string | null) => {
  const m = Math.max(0, Math.round(((b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

export function ShiftSummaryRow({ shift, testId }: { shift: OperationalShift; testId: string }) {
  const s = shift.summary;
  return <div data-testid={testId} className="space-y-2">
    <div className="grid grid-cols-4 gap-2 text-center">
      {[['Terminados', s.completed, 'text-[#256b55]'], ['En curso', s.active, 'text-[#906d19]'], ['Pendientes', s.pending, 'text-[#a64a30]'], ['Min. servicio', s.serviceMinutes, 'text-[#21627a]']].map(([l, v, c]) =>
        <div key={l as string} className="rounded-xl bg-[#f1efe5] px-2 py-2"><strong className={`mono block text-lg ${c}`}>{v}</strong><span className="text-[10px] font-bold uppercase tracking-wider text-[#71877e]">{l}</span></div>)}
    </div>
    {s.orderNumbers.length > 0 && <p className="text-xs text-[#55756b]"><span className="font-bold">Órdenes:</span> <span className="mono">{s.orderNumbers.join(', ')}</span></p>}
    {s.pendingOrderNumbers.length > 0 && <p className="text-xs text-[#a64a30]"><span className="font-bold">Pendientes:</span> <span className="mono">{s.pendingOrderNumbers.join(', ')}</span></p>}
    {shift.notes.trim() && <p className="whitespace-pre-wrap rounded-lg border-l-2 border-[#f0bd3e] bg-[#fffaf0] px-3 py-2 text-xs text-[#5b5340]"><span className="font-bold">Observación:</span> {shift.notes}</p>}
  </div>;
}

function ShiftCard({ shift, label }: { shift: OperationalShift; label: string }) {
  const open = !shift.closedAt;
  return <li data-testid={`card-shift-${shift.id}`} className={`rounded-2xl border p-4 ${open ? 'border-[#b8d3c7] bg-card' : 'border-[#e0ddd2] bg-[#f6f3ea]'}`}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div><p className="font-bold text-[#173a32]">{label}</p><p className="mono text-xs text-[#668279]">{dt(shift.openedAt)} → {shift.closedAt ? dt(shift.closedAt) : 'ahora'} · {duration(shift.openedAt, shift.closedAt)}</p></div>
      <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${open ? 'bg-[#e4efe9] text-[#256b55]' : 'bg-[#eee8df] text-[#71675a]'}`}>{open ? 'Abierto' : 'Cerrado'}</span>
    </div>
    <ShiftSummaryRow shift={shift} testId={`summary-shift-${shift.id}`} />
  </li>;
}

export function WorkforcePage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const me = useGetCurrentUser();
  const isAdmin = me.data?.role === UserRole.ADMIN;
  const settings = useGetBranchSettings();
  const branchesQ = useGetBranches({ query: { queryKey: getGetBranchesQueryKey(), enabled: isAdmin } });
  const activeBranches = useMemo(() => (branchesQ.data ?? []).filter((b) => b.active), [branchesQ.data]);
  const [picked, setPicked] = useState<number | null>(null);
  const [historyBranch, setHistoryBranch] = useState<number | null>(null);
  const [historyWorker, setHistoryWorker] = useState('');
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');
  const ownBranch = settings.data?.id ?? me.data?.branchId;
  const branchId = (isAdmin ? picked ?? ownBranch ?? activeBranches[0]?.id : ownBranch) ?? 0;
  const params = { branchId };
  const wf = useGetWorkforce(params, { query: { queryKey: getGetWorkforceQueryKey(params), refetchInterval: 5000, enabled: branchId > 0 } });
  const historyParams = {
    ...(isAdmin && historyBranch ? { branchId: historyBranch } : {}),
    ...(historyWorker ? { workerId: historyWorker } : {}),
    ...(historyFrom ? { from: historyFrom } : {}),
    ...(historyTo ? { to: historyTo } : {}),
  };
  const historyRangeValid = !historyFrom || !historyTo || historyFrom <= historyTo;
  const history = useGetWorkforceHistory(historyParams, {
    query: {
      queryKey: getGetWorkforceHistoryQueryKey(historyParams),
      enabled: !!me.data && historyRangeValid &&
        (me.data.role === UserRole.ADMIN || me.data.role === UserRole.SUPERVISOR),
    },
  });
  const openM = useOpenBranchShift();
  const closeM = useCloseBranchShift();
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<'open' | 'close' | null>(null);

  const data = wf.data;
  const current = data?.branchShift ?? null;
  const activeTotal = current?.summary.active ?? 0;
  const pendingTotal = current?.summary.pending ?? 0;
  const openWorkers = data?.openWorkerCount ?? 0;
  const closeBlock = !current ? '' : activeTotal > 0 ? `Hay ${activeTotal} servicio(s) en curso. Deben finalizarse antes de cerrar.` : openWorkers > 0 ? `Hay ${openWorkers} turno(s) individual(es) abiertos. Cada trabajador debe cerrar el suyo.` : pendingTotal > 0 && !notes.trim() ? `Quedan ${pendingTotal} orden(es) pendientes: escribe una observación para cerrar.` : '';
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: getGetWorkforceQueryKey(params) }),
    qc.invalidateQueries({ queryKey: getGetWorkforceHistoryQueryKey() }),
  ]);

  if (me.data && me.data.role !== UserRole.ADMIN && me.data.role !== UserRole.SUPERVISOR) {
    return <main className="p-6"><div role="alert" className="rounded-2xl border border-[#e8c7bc] bg-[#fff1eb] p-5 text-sm font-semibold text-[#a64a30]">Solo supervisores y el dueño gestionan turnos operativos.</div></main>;
  }

  const run = () => {
    const kind = confirm;
    setConfirm(null); setError('');
    const opts = {
      onSuccess: () => { setNotes(''); toast({ title: kind === 'open' ? 'Turno de sucursal abierto' : 'Turno de sucursal cerrado' }); void refresh(); },
      onError: (err: unknown) => { setError(errorMessage(err, 'No se pudo completar la acción.')); void refresh(); },
    };
    if (kind === 'open') openM.mutate({ data: { branchId, notes: notes.trim() } }, opts);
    else if (kind === 'close' && current) closeM.mutate({ data: { branchId, notes: notes.trim(), expectedShiftId: current.id } }, opts);
  };
  const busy = openM.isPending || closeM.isPending;
  const loading = me.isLoading || settings.isLoading || (branchId > 0 && wf.isLoading);

  return <main data-testid="page-workforce" className="page-in mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <Link href="/workers" data-testid="link-workers" className="mb-3 inline-flex items-center gap-1.5 text-sm font-bold text-[#1e6b58] hover:underline"><ArrowLeft size={15} /> Trabajadores</Link>
        <h1 className="display-font text-3xl font-bold tracking-tight text-[#173a32]">Turnos operativos</h1>
        <p className="mt-1 max-w-2xl text-sm text-[#668279]">Apertura y cierre del trabajo en puente. <strong>No es un cierre de caja:</strong> no cuadra dinero ni pagos, solo registra quién trabajó, qué se terminó y qué quedó pendiente.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && <select aria-label="Sucursal" data-testid="select-workforce-branch" value={branchId || ''} onChange={(e) => { setPicked(Number(e.target.value)); setNotes(''); setError(''); }} className="h-11 min-w-[200px] rounded-xl border border-input bg-card px-3 text-sm font-semibold">
          {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>}
        <Button variant="outline" data-testid="button-refresh-workforce" className="h-11 rounded-xl" onClick={() => void refresh()}><RefreshCw size={15} className={wf.isFetching || history.isFetching ? 'animate-spin' : ''} /> Actualizar</Button>
      </div>
    </header>

    {wf.isError && <div role="alert" data-testid="text-workforce-error" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e8c7bc] bg-[#fff1eb] p-4 text-sm font-semibold text-[#a64a30]">{errorMessage(wf.error, 'No pudimos cargar los turnos.')}<Button size="sm" variant="outline" data-testid="button-retry-workforce" onClick={() => void wf.refetch()}>Reintentar</Button></div>}
    {!loading && branchId === 0 && <p className="rounded-2xl border border-dashed border-[#c6d6cb] p-6 text-center text-sm text-[#668279]">No hay una sucursal activa asignada.</p>}

    {loading ? <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]"><Skeleton className="h-72 rounded-2xl" /><Skeleton className="h-72 rounded-2xl" /></div> : data && <>
      <section data-testid="section-branch-shift" className="rise-in grid gap-5 rounded-2xl bg-[#173a32] p-5 text-[#f8f1de] wash-shadow lg:grid-cols-[1fr_1fr]">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.14em] text-[#9ec6b8]">{data.branchName}</p>
          <div className="mt-2 flex items-center gap-3">
            <span className={`grid h-11 w-11 place-items-center rounded-xl ${current ? 'bg-[#f4c957] text-[#173a32]' : 'bg-[#235043] text-[#9ec6b8]'}`}>{current ? <DoorOpen size={20} /> : <DoorClosed size={20} />}</span>
            <div><p data-testid="status-branch-shift" className="display-font text-2xl font-bold">{current ? 'Sucursal abierta' : 'Sucursal cerrada'}</p>
              <p className="text-sm text-[#a7c9bd]">{current ? `Desde ${dt(current.openedAt)} · ${current.workerName}` : 'Los trabajadores no pueden abrir su turno hasta que abras.'}</p></div>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[#235043] p-3"><strong data-testid="text-open-workers" className="mono block text-2xl">{openWorkers}</strong><span className="text-[10px] uppercase tracking-wider text-[#9ec6b8]">Turnos abiertos</span></div>
            <div className="rounded-xl bg-[#235043] p-3"><strong data-testid="text-active-services" className="mono block text-2xl text-[#f4c957]">{activeTotal}</strong><span className="text-[10px] uppercase tracking-wider text-[#9ec6b8]">En curso</span></div>
            <div className="rounded-xl bg-[#235043] p-3"><strong data-testid="text-pending-orders" className="mono block text-2xl">{pendingTotal}</strong><span className="text-[10px] uppercase tracking-wider text-[#9ec6b8]">Pendientes</span></div>
          </div>
          {current && <div className="mt-3 rounded-xl bg-[#f8f4e9] p-3 text-[#173a32]"><ShiftSummaryRow shift={current} testId="summary-current-branch" /></div>}
        </div>
        <div className="flex flex-col gap-3">
          <Label htmlFor="branch-notes" className="text-[#c9ddd4]">Observación {current ? 'de cierre' : 'de apertura'} <span className="font-normal text-[#9ec6b8]">({notes.length}/2000){current && pendingTotal > 0 ? ' · obligatoria con pendientes' : ''}</span></Label>
          <Textarea id="branch-notes" data-testid="input-branch-notes" maxLength={2000} value={notes} onChange={(e) => { setNotes(e.target.value); setError(''); }} placeholder={current ? 'Ej. EC-1052 queda para mañana, falta secado.' : 'Ej. Puente 2 en mantención.'} className="min-h-[110px] flex-1 border-[#356254] bg-[#235043] text-[#f8f1de] placeholder:text-[#7eafa0]" />
          {closeBlock && <p data-testid="text-close-blocked" className="flex items-start gap-2 rounded-lg bg-[#fff0c9] px-3 py-2 text-sm font-semibold text-[#906d19]"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{closeBlock}</p>}
          {error && <p role="alert" data-testid="text-shift-action-error" className="rounded-lg bg-[#fbe5d9] px-3 py-2 text-sm font-semibold text-[#a64a30]">{error}</p>}
          {current
            ? <Button data-testid="button-close-branch-shift" disabled={busy || !!closeBlock} onClick={() => setConfirm('close')} className="h-12 rounded-xl bg-[#f4c957] font-bold text-[#173a32] hover:bg-[#f0bd3e]">{closeM.isPending ? 'Cerrando…' : 'Cerrar turno de sucursal'}</Button>
            : <Button data-testid="button-open-branch-shift" disabled={busy} onClick={() => setConfirm('open')} className="h-12 rounded-xl bg-[#f4c957] font-bold text-[#173a32] hover:bg-[#f0bd3e]">{openM.isPending ? 'Abriendo…' : 'Abrir turno de sucursal'}</Button>}
        </div>
      </section>

      <section data-testid="section-worker-shifts">
        <h2 className="display-font mb-3 flex items-center gap-2 text-lg font-bold text-[#1f5143]"><UsersRound size={17} /> Turnos individuales abiertos</h2>
        {data.workerShifts.filter((s) => !s.closedAt).length === 0 ? <p className="rounded-2xl border border-dashed border-[#c6d6cb] p-6 text-center text-sm text-[#668279]">No hay turnos individuales abiertos.</p>
          : <ul className="space-y-3">{data.workerShifts.filter((s) => !s.closedAt).map((s) => <ShiftCard key={s.id} shift={s} label={s.workerName} />)}</ul>}
      </section>
        <section className="rounded-2xl border border-[#e0ddd2] bg-card p-4">
          <h2 className="display-font mb-1 flex items-center gap-2 text-lg font-bold text-[#1f5143]"><History size={17} /> Historial de turnos</h2>
          <p className="mb-4 flex items-center gap-1 text-xs text-[#71877e]"><Clock3 size={12} /> Consulta de cierres guardados; este historial no permite editarlos.</p>
          <div data-testid="filters-workforce-history" className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="history-branch">Sucursal</Label>
              {isAdmin
                ? <select id="history-branch" data-testid="select-history-branch" value={historyBranch ?? ''} onChange={(e) => { setHistoryBranch(e.target.value ? Number(e.target.value) : null); setHistoryWorker(''); }} className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm">
                  <option value="">Todas las sucursales</option>
                  {(branchesQ.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}{b.active ? '' : ' · inactiva'}</option>)}
                </select>
                : <div className="flex h-10 items-center rounded-xl border border-input bg-[#f6f3ea] px-3 text-sm font-semibold text-[#668279]">{data.branchName}</div>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="history-worker">Trabajador</Label>
              <select id="history-worker" data-testid="select-history-worker" value={historyWorker} onChange={(e) => setHistoryWorker(e.target.value)} className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm">
                <option value="">Todos los trabajadores</option>
                {(history.data?.workers ?? []).map((worker) => <option key={worker.userId} value={worker.userId}>{worker.workerName}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="history-from">Cierre desde</Label>
              <input id="history-from" data-testid="input-history-from" type="date" value={historyFrom} onChange={(e) => setHistoryFrom(e.target.value)} className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="history-to">Cierre hasta</Label>
              <input id="history-to" data-testid="input-history-to" type="date" value={historyTo} onChange={(e) => setHistoryTo(e.target.value)} className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm" />
            </div>
          </div>
          {!historyRangeValid && <p role="alert" data-testid="text-history-date-error" className="mb-4 rounded-lg bg-[#fff0c9] px-3 py-2 text-sm font-semibold text-[#906d19]">La fecha inicial debe ser anterior o igual a la fecha final.</p>}
          {history.isError && <p role="alert" data-testid="text-workforce-history-error" className="mb-4 rounded-lg bg-[#fff1eb] px-3 py-2 text-sm font-semibold text-[#a64a30]">{errorMessage(history.error, 'No pudimos cargar el historial.')}</p>}
          {history.isLoading ? <Skeleton className="h-40 rounded-xl" /> : history.data && <>
            <div className="grid gap-6 lg:grid-cols-2">
              <section data-testid="section-worker-history">
                <h3 className="mb-3 font-bold text-[#1f5143]">Turnos individuales cerrados ({history.data.workerShifts.length})</h3>
                {history.data.workerShifts.length === 0 ? <p className="rounded-xl border border-dashed border-[#c6d6cb] p-5 text-center text-sm text-[#668279]">No hay cierres individuales que coincidan con estos filtros.</p>
                  : <ul className="max-h-[34rem] space-y-3 overflow-y-auto pr-1">{history.data.workerShifts.map((s) => <ShiftCard key={`worker-${s.id}`} shift={s} label={`${s.workerName} · ${s.branchName}`} />)}</ul>}
              </section>
              <section data-testid="section-branch-history">
                <h3 className="mb-3 font-bold text-[#1f5143]">Turnos de sucursal cerrados ({history.data.branchHistory.length})</h3>
                {history.data.branchHistory.length === 0 ? <p className="rounded-xl border border-dashed border-[#c6d6cb] p-5 text-center text-sm text-[#668279]">No hay cierres de sucursal que coincidan con estos filtros.</p>
                  : <ul className="max-h-[34rem] space-y-3 overflow-y-auto pr-1">{history.data.branchHistory.map((s) => <ShiftCard key={`branch-${s.id}`} shift={s} label={`Turno de sucursal · ${s.branchName}`} />)}</ul>}
              </section>
            </div>
          </>}
        </section>
    </>}

    <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
      <AlertDialogContent data-testid="dialog-confirm-shift">
        <AlertDialogHeader>
          <AlertDialogTitle>{confirm === 'open' ? `Abrir turno en ${data?.branchName ?? ''}` : `Cerrar turno en ${data?.branchName ?? ''}`}</AlertDialogTitle>
          <AlertDialogDescription>{confirm === 'open'
            ? 'Los trabajadores podrán abrir sus turnos individuales y comenzar servicios.'
            : `Cierre operativo, no de caja. Quedará en el historial sin posibilidad de edición${pendingTotal ? `, con ${pendingTotal} orden(es) pendiente(s) y tu observación` : ''}.`}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-cancel-shift">Cancelar</AlertDialogCancel>
          <AlertDialogAction data-testid="button-confirm-shift" onClick={run}>{confirm === 'open' ? 'Abrir turno' : 'Confirmar cierre'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </main>;
}

export default WorkforcePage;

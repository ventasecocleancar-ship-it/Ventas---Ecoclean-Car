import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Clock3, LoaderCircle, LogIn, LogOut } from 'lucide-react';
import {
  type OperationalShift,
  getGetWorkerShiftQueryKey, useCloseWorkerShift, useGetWorkerShift, useOpenWorkerShift,
} from '@workspace/api-client-react';

function errorMessage(err: unknown, fallback: string) {
  const e = err as { data?: unknown; message?: string } | null;
  const d = e?.data as Record<string, unknown> | string | undefined;
  if (typeof d === 'string' && d.trim()) return d;
  if (d && typeof d === 'object') for (const k of ['error', 'message', 'detail']) if (typeof d[k] === 'string' && (d[k] as string).trim()) return d[k] as string;
  if (e?.message) return e.message.replace(/^HTTP \d+[^:]*:\s*/, '');
  return fallback;
}
const dt = (v: string) => new Intl.DateTimeFormat('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(v));

function Summary({ shift }: { shift: OperationalShift }) {
  const s = shift.summary;
  return <div className="space-y-2">
    <div className="grid grid-cols-4 gap-2 text-center">
      {[['Listos', s.completed], ['En curso', s.active], ['Pendientes', s.pending], ['Minutos', s.serviceMinutes]].map(([l, v]) =>
        <div key={l} className="rounded-xl bg-[#eef1e6] px-1 py-2"><strong className="font-mono-ui block text-lg text-[#315e50]">{v}</strong><span className="text-[10px] font-bold uppercase tracking-wider text-[#7c8a80]">{l}</span></div>)}
    </div>
    {s.orderNumbers.length > 0 && <p className="text-xs text-[#5d7269]"><b>Órdenes:</b> <span className="font-mono-ui">{s.orderNumbers.join(', ')}</span></p>}
    {s.pendingOrderNumbers.length > 0 && <p className="text-xs text-[#916a32]"><b>Pendientes:</b> <span className="font-mono-ui">{s.pendingOrderNumbers.join(', ')}</span></p>}
    {shift.notes.trim() && <p className="whitespace-pre-wrap rounded-lg bg-[#f6efe0] px-3 py-2 text-xs text-[#6b5a3a]"><b>Observación:</b> {shift.notes}</p>}
  </div>;
}

export function WorkerShiftPanel({ request, onChange }: { request: { headers: Record<string, string> }; onChange: () => void }) {
  const qc = useQueryClient();
  const q = useGetWorkerShift({ request, query: { queryKey: getGetWorkerShiftQueryKey(), refetchInterval: 5000, retry: false } });
  const openM = useOpenWorkerShift({ request });
  const closeM = useCloseWorkerShift({ request });
  const [notes, setNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const done = () => { setNotes(''); setConfirming(false); setError(''); void qc.invalidateQueries({ queryKey: getGetWorkerShiftQueryKey() }); onChange(); };
  const fail = (err: unknown) => { setConfirming(false); setError(errorMessage(err, 'No se pudo completar la acción.')); void qc.invalidateQueries({ queryKey: getGetWorkerShiftQueryKey() }); };

  if (q.isLoading) return <section data-testid="panel-worker-shift" className="h-40 animate-pulse rounded-[1.5rem] bg-[#e7eadf]" aria-label="Cargando turno" />;
  if (q.isError || !q.data) return <section data-testid="panel-worker-shift" role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-[#edcbc1] bg-[#fbefeb] p-5 text-sm text-[#8e3931]"><span className="flex items-center gap-2"><CircleAlert size={18} />{errorMessage(q.error, 'No pudimos cargar tu turno.')}</span><button type="button" data-testid="button-retry-shift" onClick={() => void q.refetch()} className="min-h-11 rounded-xl border border-[#e2b9ae] px-4 font-semibold">Reintentar</button></section>;

  const { currentShift: cur, history, branchOpen } = q.data;
  const active = cur?.summary.active ?? 0;
  const pending = cur?.summary.pending ?? 0;
  const block = active > 0 ? `Tienes ${active} servicio(s) en curso. Finalízalos antes de cerrar tu turno.` : pending > 0 && !notes.trim() ? `Tienes ${pending} orden(es) asignada(s) sin terminar: escribe una observación.` : '';
  const busy = openM.isPending || closeM.isPending;

  return <section data-testid="panel-worker-shift" className="rounded-[1.5rem] border border-[#dbe3d8] bg-[#fffdf7] p-5 shadow-[0_4px_18px_rgba(32,60,52,.035)] sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[.15em] text-[#82917f]">Mi turno</p>
        <h2 data-testid="status-worker-shift" className="mt-1 text-2xl font-bold tracking-[-.04em] text-[#25483d]">{cur ? `Abierto desde ${dt(cur.openedAt)}` : 'Sin turno abierto'}</h2>
      </div>
      <span className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${branchOpen ? 'bg-[#e8efd9] text-[#4f703c]' : 'bg-[#f2e8d8] text-[#916a32]'}`} data-testid="status-branch-open">{branchOpen ? 'Sucursal abierta' : 'Sucursal cerrada'}</span>
    </div>

    {!cur && <div className="mt-4 space-y-3">
      <p className="text-sm text-[#66786e]">{branchOpen ? 'Abre tu turno antes de comenzar cualquier servicio.' : 'El supervisor debe abrir el turno de la sucursal antes de que puedas abrir el tuyo.'}</p>
      <button type="button" data-testid="button-open-worker-shift" disabled={!branchOpen || busy} onClick={() => { setError(''); openM.mutate(undefined, { onSuccess: done, onError: fail }); }} className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-[#315e50] px-5 font-bold text-white hover:bg-[#24483d] disabled:cursor-not-allowed disabled:opacity-50">{openM.isPending ? <LoaderCircle size={18} className="animate-spin" /> : <LogIn size={18} />} Abrir mi turno</button>
    </div>}

    {cur && <div className="mt-4 space-y-3">
      <Summary shift={cur} />
      <label htmlFor="worker-shift-notes" className="block text-sm font-bold text-[#315e50]">Observación de cierre <span className="font-normal text-[#819087]">({notes.length}/2000){pending > 0 ? ' · obligatoria' : ''}</span></label>
      <textarea id="worker-shift-notes" data-testid="input-worker-shift-notes" maxLength={2000} value={notes} onChange={(e) => { setNotes(e.target.value); setError(''); setConfirming(false); }} rows={3} placeholder="Ej. EC-1052 queda sin secar, falta aspirado." className="w-full rounded-xl border border-[#cfdad0] bg-[#fdfcf6] p-3 text-base text-[#203c34]" />
      {block && <p data-testid="text-worker-close-blocked" className="flex items-start gap-2 rounded-xl bg-[#f6efe0] p-3 text-sm text-[#916a32]"><CircleAlert size={17} className="mt-0.5 shrink-0" />{block}</p>}
      {!confirming
        ? <button type="button" data-testid="button-close-worker-shift" disabled={!!block || busy} onClick={() => setConfirming(true)} className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl border border-[#cfdbd3] font-bold text-[#315e50] hover:bg-[#edf2e8] disabled:cursor-not-allowed disabled:opacity-50"><LogOut size={18} /> Cerrar mi turno</button>
        : <div className="rounded-xl border border-[#d7c39a] bg-[#fbf6ea] p-4">
          <p className="text-sm font-semibold text-[#5b4a2a]">¿Cerrar tu turno? No podrás iniciar servicios hasta abrir otro.{pending ? ` Quedan ${pending} pendiente(s).` : ''}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" data-testid="button-cancel-close-shift" onClick={() => setConfirming(false)} className="min-h-12 rounded-xl border border-[#cfdbd3] font-semibold text-[#315e50]">Cancelar</button>
            <button type="button" data-testid="button-confirm-close-shift" disabled={busy} onClick={() => closeM.mutate({ data: { expectedShiftId: cur.id, notes: notes.trim() } }, { onSuccess: done, onError: fail })} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#315e50] font-bold text-white disabled:opacity-60">{closeM.isPending && <LoaderCircle size={16} className="animate-spin" />} Confirmar cierre</button>
          </div>
        </div>}
    </div>}

    {error && <p role="alert" data-testid="text-worker-shift-error" className="mt-3 flex items-start gap-2 rounded-xl border border-[#edcbc1] bg-[#fbefeb] p-3 text-sm text-[#8e3931]"><CircleAlert size={17} className="mt-0.5 shrink-0" />{error}</p>}

    {history.length > 0 && <details className="mt-5 border-t border-[#e9ede6] pt-4">
      <summary data-testid="button-toggle-shift-history" className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold text-[#526b5d]"><Clock3 size={16} /> Turnos recientes ({history.length})</summary>
      <ul className="mt-3 space-y-3">{history.map((s) => <li key={s.id} data-testid={`card-worker-history-${s.id}`} className="rounded-xl border border-[#e3e8df] p-3"><p className="mb-2 font-mono-ui text-xs text-[#708178]">{dt(s.openedAt)} → {s.closedAt ? dt(s.closedAt) : 'abierto'}</p><Summary shift={s} /></li>)}</ul>
    </details>}
  </section>;
}

export default WorkerShiftPanel;

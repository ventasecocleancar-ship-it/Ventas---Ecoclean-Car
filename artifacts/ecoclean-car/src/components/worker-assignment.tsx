import { useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, UserRound, UserPlus } from 'lucide-react';
import {
  type Order, UserRole,
  getGetOrderQueryKey, getGetOrdersQueryKey, getGetWorkerOrdersQueryKey, getGetWorkerTeamQueryKey,
  useAssignOrderWorker, useGetCurrentUser, useGetWorkerTeam,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

function errorMessage(err: unknown, fallback: string) {
  const e = err as { data?: unknown; message?: string } | null;
  const d = e?.data as Record<string, unknown> | string | undefined;
  if (typeof d === 'string' && d.trim()) return d;
  if (d && typeof d === 'object') for (const k of ['error', 'message', 'detail']) if (typeof d[k] === 'string' && (d[k] as string).trim()) return d[k] as string;
  if (e?.message) return e.message.replace(/^HTTP \d+[^:]*:\s*/, '');
  return fallback;
}

export function WorkerPicker({ value, onChange, branchId, disabled }: { value: string; onChange: (id: string) => void; branchId?: number; disabled?: boolean }) {
  const team = useGetWorkerTeam({ query: { queryKey: getGetWorkerTeamQueryKey(), refetchInterval: 5000 } });
  const members = (team.data ?? []).filter((m) => branchId == null || m.branchId == null || m.branchId === branchId);
  const active = members.filter((m) => m.status === 'ACTIVO');
  const invited = members.filter((m) => m.status === 'INVITADO');
  const missing = !!value && !!team.data && !active.some((m) => m.id === value);

  if (team.isLoading) return <div data-testid="status-worker-picker-loading" className="h-11 animate-pulse rounded-xl bg-[#ece8dc]" aria-label="Cargando trabajadores" />;
  if (team.isError) return <div role="alert" data-testid="text-worker-picker-error" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c7bc] bg-[#fff1eb] p-3 text-sm font-semibold text-[#a64a30]">{errorMessage(team.error, 'No pudimos cargar el equipo.')}<Button size="sm" variant="outline" type="button" data-testid="button-retry-worker-picker" onClick={() => void team.refetch()}>Reintentar</Button></div>;

  return <div className="space-y-2">
    <select aria-label="Trabajador asignado" data-testid="select-assigned-worker" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-full rounded-xl border border-input bg-[#fbf8ef] px-3 text-sm font-semibold text-[#173a32] disabled:opacity-60">
      <option value="">Sin asignar</option>
      {missing && <option value={value}>Cuenta no disponible</option>}
      {active.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.deviceBound ? '' : ' · sin tablet'}</option>)}
      {invited.map((m) => <option key={m.id} value={`invited:${m.id}`} disabled>{m.displayName} · invitación pendiente</option>)}
    </select>
    {missing && <p data-testid="text-worker-unavailable" className="flex items-start gap-2 text-xs font-semibold text-[#a64a30]"><AlertTriangle size={14} className="mt-0.5 shrink-0" />La cuenta asignada ya no está activa en esta sucursal. Elige otra o deja la orden sin asignar.</p>}
    {active.length === 0 && <p className="text-xs text-[#668279]">No hay trabajadores activos en esta sucursal. <Link href="/workers" data-testid="link-add-workers" className="inline-flex items-center gap-1 font-bold text-[#1e6b58] underline"><UserPlus size={12} /> Agregar en Trabajadores</Link></p>}
  </div>;
}

export function OrderAssignment({ order }: { order: Order }) {
  const qc = useQueryClient();
  const me = useGetCurrentUser();
  const assign = useAssignOrderWorker();
  const current = order.assignedWorkerId ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const canEdit = (me.data?.role === UserRole.ADMIN || me.data?.role === UserRole.SUPERVISOR) && order.status === 'INGRESADO' && !order.serviceStartedAt;
  const value = draft ?? current;
  const dirty = value !== current;

  const save = () => {
    setError('');
    assign.mutate({ id: order.id, data: { workerId: value || null } }, {
      onSuccess: () => {
        setDraft(null);
        void qc.invalidateQueries({ queryKey: getGetOrdersQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetOrderQueryKey(order.id) });
        void qc.invalidateQueries({ queryKey: getGetWorkerOrdersQueryKey() });
      },
      onError: (err) => setError(errorMessage(err, 'No se pudo cambiar la asignación.')),
    });
  };

  return <section data-testid="section-order-assignment" className="rounded-2xl border border-[#d9e0d5] bg-card p-4">
    <div className="flex items-center gap-3">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-[#dfeee4] text-[#1e6b58]"><UserRound size={16} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold uppercase tracking-[.12em] text-[#71877e]">Trabajador asignado</p>
        <p data-testid="text-assigned-worker" className="truncate font-bold text-[#173a32]">{order.assignedWorkerName ?? (order.assignedWorkerId ? 'Cuenta no disponible' : 'Sin asignar')}</p>
      </div>
    </div>
    {canEdit && <div className="mt-3 space-y-2">
      <WorkerPicker value={value} onChange={(id) => { setDraft(id); setError(''); }} branchId={order.branchId} disabled={assign.isPending} />
      {dirty && <div className="flex gap-2">
        <Button type="button" data-testid="button-save-assignment" disabled={assign.isPending} onClick={save} className="h-11 flex-1 rounded-xl font-bold">{assign.isPending ? 'Guardando…' : value ? 'Asignar' : 'Quitar asignación'}</Button>
        <Button type="button" variant="ghost" data-testid="button-revert-assignment" disabled={assign.isPending} onClick={() => setDraft(null)} className="h-11 rounded-xl">Deshacer</Button>
      </div>}
      <Link href="/workers" data-testid="link-manage-workers" className="inline-block text-xs font-bold text-[#1e6b58] underline">Gestionar trabajadores</Link>
    </div>}
    {!canEdit && order.status === 'INGRESADO' && order.serviceStartedAt == null && me.data && <p className="mt-2 text-xs text-[#71877e]">Solo supervisores y el dueño pueden cambiar la asignación.</p>}
    {error && <p role="alert" data-testid="text-assignment-error" className="mt-2 rounded-lg bg-[#fbe5d9] px-3 py-2 text-sm font-semibold text-[#a64a30]">{error}</p>}
  </section>;
}

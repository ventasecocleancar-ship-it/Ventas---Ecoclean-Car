import { type FormEvent, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, Check, MapPin, Pencil, Plus, Power, RefreshCw, UsersRound, X } from 'lucide-react';
import {
  type Branch, type UserAccount, UserRole,
  getGetBranchesQueryKey, getGetBranchSettingsQueryKey, getGetCurrentUserQueryKey, getGetUsersQueryKey, getGetWorkerTeamQueryKey,
  useAssignStaffBranch, useCreateBranch, useGetBranches, useGetBranchSettings, useGetCurrentUser, useGetUsers, useUpdateBranch,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';

const roleLabel: Record<string, string> = { ADMIN: 'Dueño', SUPERVISOR: 'Supervisor', CAJERO: 'Cajero', OPERADOR: 'Trabajador' };
const statusTone: Record<string, string> = {
  ACTIVO: 'bg-[#e4efe9] text-[#256b55]', INVITADO: 'bg-[#fff0c9] text-[#906d19]', BLOQUEADO: 'bg-[#f2e2e2] text-[#954d4d]',
};

function errorMessage(err: unknown, fallback: string) {
  const e = err as { data?: unknown; message?: string; status?: number } | null;
  const d = e?.data as Record<string, unknown> | string | undefined;
  if (typeof d === 'string' && d.trim()) return d;
  if (d && typeof d === 'object') {
    for (const k of ['error', 'message', 'detail']) if (typeof d[k] === 'string' && (d[k] as string).trim()) return d[k] as string;
  }
  if (e?.message) return e.message.replace(/^HTTP \d+[^:]*:\s*/, '');
  return fallback;
}

function validate(name: string, address: string) {
  const n = name.trim();
  if (n.length < 1) return 'El nombre es obligatorio.';
  if (n.length > 100) return 'El nombre admite hasta 100 caracteres.';
  if (address.trim().length > 250) return 'La dirección admite hasta 250 caracteres.';
  return '';
}

type Confirm =
  | { kind: 'deactivate'; branch: Branch }
  | { kind: 'move'; user: UserAccount; branchId: number; self: boolean };

export function BranchesPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const branchesQ = useGetBranches({ query: { queryKey: getGetBranchesQueryKey(), refetchInterval: 15000 } });
  const usersQ = useGetUsers({ query: { queryKey: getGetUsersQueryKey(), refetchInterval: 15000 } });
  const me = useGetCurrentUser();
  const settings = useGetBranchSettings();
  const createBranch = useCreateBranch();
  const updateBranch = useUpdateBranch();
  const assign = useAssignStaffBranch();

  const [newName, setNewName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [createError, setCreateError] = useState('');
  const [editing, setEditing] = useState<Record<number, { name: string; address: string; error: string }>>({});
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [ownDraft, setOwnDraft] = useState<number | null>(null);
  const [ownError, setOwnError] = useState('');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [filter, setFilter] = useState<number | 'all'>('all');
  const [busyKey, setBusyKey] = useState('');

  const branches = useMemo(() => branchesQ.data ?? [], [branchesQ.data]);
  const users = useMemo(() => usersQ.data ?? [], [usersQ.data]);
  const branchName = (id?: number) => branches.find((b) => b.id === (id ?? 1))?.name ?? `Sucursal ${id ?? 1}`;
  const meAccount = users.find((u) => u.id === me.data?.id);
  const myBranch = me.data?.branchId ?? meAccount?.branchId ?? 1;
  const staff = users.filter((u) => u.role !== UserRole.ADMIN);
  const counts = useMemo(() => {
    const c: Record<number, number> = {};
    for (const u of users) if (u.role !== UserRole.ADMIN) c[u.branchId ?? 1] = (c[u.branchId ?? 1] ?? 0) + 1;
    return c;
  }, [users]);
  const visibleStaff = filter === 'all' ? staff : staff.filter((u) => (u.branchId ?? 1) === filter);
  const activeBranches = branches.filter((b) => b.active);

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: getGetBranchesQueryKey() }),
    qc.invalidateQueries({ queryKey: getGetUsersQueryKey() }),
    qc.invalidateQueries({ queryKey: getGetBranchSettingsQueryKey() }),
    qc.invalidateQueries({ queryKey: getGetCurrentUserQueryKey() }),
    qc.invalidateQueries({ queryKey: getGetWorkerTeamQueryKey() }),
  ]);

  if (me.data && me.data.role !== UserRole.ADMIN) {
    return <main className="p-6"><div role="alert" data-testid="text-branches-forbidden" className="rounded-2xl border border-[#e8c7bc] bg-[#fff1eb] p-5 text-sm font-semibold text-[#a64a30]">Solo el dueño puede administrar sucursales. <Link href="/settings" className="underline">Volver a configuración</Link></div></main>;
  }

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    const v = validate(newName, newAddress);
    if (v) { setCreateError(v); return; }
    setCreateError('');
    createBranch.mutate({ data: { name: newName.trim(), address: newAddress.trim() } }, {
      onSuccess: (b) => { setNewName(''); setNewAddress(''); toast({ title: 'Sucursal creada', description: `${b.name} ya puede recibir personal.` }); void refresh(); },
      onError: (err) => setCreateError(errorMessage(err, 'No se pudo crear la sucursal.')),
    });
  };

  const saveEdit = (b: Branch) => {
    const d = editing[b.id];
    if (!d) return;
    const v = validate(d.name, d.address);
    if (v) { setEditing((s) => ({ ...s, [b.id]: { ...d, error: v } })); return; }
    setBusyKey(`edit-${b.id}`);
    updateBranch.mutate({ id: b.id, data: { name: d.name.trim(), address: d.address.trim() } }, {
      onSuccess: () => { setEditing((s) => { const n = { ...s }; delete n[b.id]; return n; }); toast({ title: 'Sucursal actualizada' }); void refresh(); },
      onError: (err) => setEditing((s) => ({ ...s, [b.id]: { ...d, error: errorMessage(err, 'No se pudo guardar.') } })),
      onSettled: () => setBusyKey(''),
    });
  };

  const setActive = (b: Branch, active: boolean) => {
    setBusyKey(`active-${b.id}`);
    updateBranch.mutate({ id: b.id, data: { active } }, {
      onSuccess: () => { toast({ title: active ? 'Sucursal reactivada' : 'Sucursal desactivada', description: b.name }); void refresh(); },
      onError: (err) => toast({ variant: 'destructive', title: active ? 'No se pudo reactivar' : 'No se pudo desactivar', description: errorMessage(err, 'Inténtalo nuevamente.') }),
      onSettled: () => setBusyKey(''),
    });
  };

  const doMove = (user: UserAccount, branchId: number, self: boolean) => {
    const key = self ? 'own' : user.id;
    setBusyKey(`move-${key}`);
    if (self) setOwnError(''); else setRowErrors((s) => ({ ...s, [user.id]: '' }));
    assign.mutate({ data: { email: user.email, branchId } }, {
      onSuccess: () => {
        qc.setQueryData<UserAccount[]>(getGetUsersQueryKey(), current => current?.map(account =>
          account.id === user.id ? { ...account, branchId } : account));
        if (self) {
          qc.setQueryData(getGetCurrentUserQueryKey(), { ...me.data, branchId });
          const branch = branches.find(item => item.id === branchId);
          if (branch) qc.setQueryData(getGetBranchSettingsQueryKey(), { id: branch.id, name: branch.name, address: branch.address });
        }
        if (self) setOwnDraft(null); else setDrafts((s) => { const n = { ...s }; delete n[user.id]; return n; });
        toast({ title: self ? 'Sucursal operativa cambiada' : 'Personal reasignado', description: self ? `Ahora operas en ${branchName(branchId)}.` : `${user.firstName} ${user.lastName} quedó en ${branchName(branchId)}.` });
        void refresh();
      },
      onError: (err) => {
        const m = errorMessage(err, 'No se pudo cambiar la sucursal.');
        if (self) setOwnError(m); else setRowErrors((s) => ({ ...s, [user.id]: m }));
      },
      onSettled: () => setBusyKey(''),
    });
  };

  const loading = branchesQ.isLoading || usersQ.isLoading || me.isLoading;
  const loadError = branchesQ.isError || usersQ.isError;
  const ownValue = ownDraft ?? myBranch;

  return <main className="page-in mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6" data-testid="page-branches">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <Link href="/settings" data-testid="link-back-settings" className="mb-3 inline-flex items-center gap-1.5 rounded-full text-sm font-bold text-[#1e6b58] hover:underline focus-visible:outline-2 focus-visible:outline-[#1e6b58]"><ArrowLeft size={15} /> Configuración</Link>
        <h1 className="display-font text-3xl font-bold tracking-tight text-[#173a32]">Sucursales y personal</h1>
        <p className="mt-1 max-w-2xl text-sm text-[#668279]">Cada supervisor, cajero y trabajador ve solo las órdenes de su sucursal. Tus reportes siguen consolidados.</p>
      </div>
      <Button variant="outline" data-testid="button-refresh-branches" onClick={() => void refresh()} className="rounded-xl"><RefreshCw size={15} className={branchesQ.isFetching || usersQ.isFetching ? 'animate-spin' : ''} /> Actualizar</Button>
    </header>

    {loadError && <div role="alert" data-testid="text-branches-load-error" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e8c7bc] bg-[#fff1eb] p-4 text-sm font-semibold text-[#a64a30]">
      {errorMessage(branchesQ.error ?? usersQ.error, 'No pudimos cargar sucursales o personal.')}
      <Button size="sm" variant="outline" data-testid="button-retry-branches" onClick={() => void refresh()}>Reintentar</Button>
    </div>}

    {/* Own operating branch */}
    <section className="rise-in rounded-2xl bg-[#173a32] p-5 text-[#f8f1de] wash-shadow" data-testid="section-own-branch">
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#f4c957] text-[#173a32]"><Building2 size={20} /></div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-[.14em] text-[#9ec6b8]">Tu sucursal operativa</p>
          <p className="text-sm text-[#c9ddd4]">Donde se crean tus órdenes e invitaciones. Actual: <strong data-testid="text-own-branch" className="text-[#f8f1de]">{loading ? '…' : branchName(myBranch)}</strong>{settings.data?.address ? <span className="text-[#9ec6b8]"> · {settings.data.address}</span> : null}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <select aria-label="Elegir sucursal operativa" data-testid="select-own-branch" disabled={loading || !meAccount} value={ownValue} onChange={(e) => setOwnDraft(Number(e.target.value))} className="h-11 min-w-[200px] flex-1 rounded-xl border border-[#356254] bg-[#235043] px-3 text-sm font-semibold text-[#f8f1de]">
            {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <Button data-testid="button-save-own-branch" disabled={!meAccount || ownDraft === null || ownDraft === myBranch || busyKey === 'move-own'} onClick={() => meAccount && ownDraft && doMove(meAccount, ownDraft, true)} className="h-11 rounded-xl bg-[#f4c957] font-bold text-[#173a32] hover:bg-[#f0bd3e]">{busyKey === 'move-own' ? 'Guardando…' : 'Operar aquí'}</Button>
        </div>
      </div>
      {!loading && !meAccount && <p className="mt-3 text-xs text-[#f4c957]" data-testid="text-own-missing">No encontramos tu correo en la lista de usuarios; no es posible cambiar tu sucursal.</p>}
      {ownError && <p role="alert" data-testid="text-own-branch-error" className="mt-3 rounded-lg bg-[#fbe5d9] px-3 py-2 text-sm font-semibold text-[#a64a30]">{ownError}</p>}
    </section>

    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
      {/* Branches */}
      <section className="space-y-4" data-testid="section-branches">
        <form onSubmit={onCreate} noValidate className="rounded-2xl border border-[#d9e0d5] bg-card p-4 soft-shadow" data-testid="form-create-branch">
          <h2 className="display-font mb-3 flex items-center gap-2 text-lg font-bold text-[#1f5143]"><Plus size={17} /> Nueva sucursal</h2>
          <div className="space-y-3">
            <div><Label htmlFor="branch-name">Nombre</Label><Input id="branch-name" data-testid="input-branch-name" maxLength={100} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ej. Ñuñoa Irarrázaval" className="mt-1.5 h-11" /></div>
            <div><Label htmlFor="branch-address">Dirección <span className="font-normal text-muted-foreground">({newAddress.length}/250)</span></Label><Input id="branch-address" data-testid="input-branch-address" maxLength={250} value={newAddress} onChange={(e) => setNewAddress(e.target.value)} placeholder="Av. Irarrázaval 3150, Ñuñoa" className="mt-1.5 h-11" /></div>
            {createError && <p role="alert" data-testid="text-create-branch-error" className="text-sm font-semibold text-[#a64a30]">{createError}</p>}
            <Button type="submit" data-testid="button-create-branch" disabled={createBranch.isPending} className="h-11 w-full rounded-xl font-bold">{createBranch.isPending ? 'Creando…' : 'Crear sucursal'}</Button>
          </div>
        </form>

        {loading ? <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
          : branches.length === 0 ? <p data-testid="text-branches-empty" className="rounded-2xl border border-dashed border-[#c6d6cb] p-6 text-center text-sm text-[#668279]">Aún no hay sucursales registradas.</p>
          : <ul className="space-y-3">{branches.map((b) => {
            const d = editing[b.id];
            const n = counts[b.id] ?? 0;
            const primary = b.id === 1;
            return <li key={b.id} data-testid={`card-branch-${b.id}`} className={`rounded-2xl border p-4 transition-colors ${b.active ? 'border-[#d9e0d5] bg-card' : 'border-dashed border-[#cfc7b8] bg-[#efeadf] opacity-80'} ${filter === b.id ? 'ring-2 ring-[#2f9274]' : ''}`}>
              {d ? <div className="space-y-2">
                <Input aria-label="Nombre de sucursal" data-testid={`input-edit-name-${b.id}`} maxLength={100} value={d.name} onChange={(e) => setEditing((s) => ({ ...s, [b.id]: { ...d, name: e.target.value, error: '' } }))} className="h-10" />
                <Input aria-label="Dirección de sucursal" data-testid={`input-edit-address-${b.id}`} maxLength={250} value={d.address} onChange={(e) => setEditing((s) => ({ ...s, [b.id]: { ...d, address: e.target.value, error: '' } }))} className="h-10" />
                {d.error && <p role="alert" data-testid={`text-edit-error-${b.id}`} className="text-sm font-semibold text-[#a64a30]">{d.error}</p>}
                <div className="flex gap-2">
                  <Button size="sm" data-testid={`button-save-branch-${b.id}`} disabled={busyKey === `edit-${b.id}`} onClick={() => saveEdit(b)}><Check size={14} /> {busyKey === `edit-${b.id}` ? 'Guardando…' : 'Guardar'}</Button>
                  <Button size="sm" variant="ghost" data-testid={`button-cancel-edit-${b.id}`} onClick={() => setEditing((s) => { const x = { ...s }; delete x[b.id]; return x; })}><X size={14} /> Cancelar</Button>
                </div>
              </div> : <>
                <div className="flex items-start justify-between gap-3">
                  <button type="button" data-testid={`button-filter-branch-${b.id}`} onClick={() => setFilter(filter === b.id ? 'all' : b.id)} className="min-w-0 text-left" aria-pressed={filter === b.id}>
                    <p className="flex flex-wrap items-center gap-2 font-bold text-[#173a32]"><span data-testid={`text-branch-name-${b.id}`}>{b.name}</span>
                      {primary && <span className="rounded-full bg-[#dcecf3] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#21627a]">Principal</span>}
                      {b.id === myBranch && <span className="rounded-full bg-[#fff0c9] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#906d19]">Tú operas aquí</span>}
                      {!b.active && <span data-testid={`status-branch-inactive-${b.id}`} className="rounded-full bg-[#f2e2e2] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#954d4d]">Inactiva</span>}
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-xs text-[#668279]"><MapPin size={12} /> {b.address || 'Sin dirección'}</p>
                  </button>
                  <span data-testid={`text-branch-staff-${b.id}`} className="mono shrink-0 rounded-lg bg-[#eef5ef] px-2 py-1 text-xs font-medium text-[#285c4d]"><UsersRound size={12} className="mr-1 inline" />{n}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" data-testid={`button-edit-branch-${b.id}`} onClick={() => setEditing((s) => ({ ...s, [b.id]: { name: b.name, address: b.address, error: '' } }))}><Pencil size={13} /> Editar</Button>
                  {b.active ? <Button size="sm" variant="outline" data-testid={`button-deactivate-branch-${b.id}`} disabled={primary || busyKey === `active-${b.id}`} title={primary ? 'La sucursal principal no se puede desactivar' : undefined} onClick={() => setConfirm({ kind: 'deactivate', branch: b })} className="text-[#a64a30]"><Power size={13} /> {busyKey === `active-${b.id}` ? 'Desactivando…' : 'Desactivar'}</Button>
                    : <Button size="sm" variant="outline" data-testid={`button-reactivate-branch-${b.id}`} disabled={busyKey === `active-${b.id}`} onClick={() => setActive(b, true)}><Power size={13} /> {busyKey === `active-${b.id}` ? 'Reactivando…' : 'Reactivar'}</Button>}
                </div>
              </>}
            </li>;
          })}</ul>}
      </section>

      {/* Staff */}
      <section className="rounded-2xl border border-[#d9e0d5] bg-card soft-shadow" data-testid="section-staff">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3e6dc] p-4">
          <h2 className="display-font text-lg font-bold text-[#1f5143]">Asignación de personal</h2>
          <select aria-label="Filtrar por sucursal" data-testid="select-staff-filter" value={filter} onChange={(e) => setFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))} className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
            <option value="all">Todas las sucursales ({staff.length})</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({counts[b.id] ?? 0})</option>)}
          </select>
        </div>
        {loading ? <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
          : visibleStaff.length === 0 ? <div data-testid="text-staff-empty" className="p-10 text-center text-sm text-[#668279]"><UsersRound className="mx-auto mb-2 text-[#9ec6b8]" />{filter === 'all' ? 'No hay supervisores, cajeros ni trabajadores todavía. Invítalos desde Usuarios o Trabajadores.' : 'Nadie asignado a esta sucursal.'}</div>
          : <ul className="divide-y divide-[#e9ebe2]">{visibleStaff.map((u) => {
            const current = u.branchId ?? 1;
            const value = drafts[u.id] ?? current;
            const dirty = value !== current;
            const busy = busyKey === `move-${u.id}`;
            return <li key={u.id} data-testid={`row-staff-${u.id}`} className={`p-4 transition-colors ${dirty ? 'bg-[#fffaf0]' : ''}`}>
              <div className="flex flex-wrap items-center gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#dfeee4] text-xs font-bold text-[#1e6b58]">{(u.firstName[0] ?? '') + (u.lastName[0] ?? '')}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[#173a32]" data-testid={`text-staff-name-${u.id}`}>{u.firstName} {u.lastName}</p>
                  <p className="truncate text-xs text-[#668279]">{u.email}</p>
                </div>
                <span className="rounded-full bg-[#eee8df] px-2 py-0.5 text-[11px] font-bold text-[#71675a]">{roleLabel[u.role] ?? u.role}</span>
                <span data-testid={`status-staff-${u.id}`} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${statusTone[u.status] ?? ''}`}>{u.status === 'INVITADO' ? 'Invitado' : u.status === 'BLOQUEADO' ? 'Bloqueado' : 'Activo'}</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 sm:pl-12">
                <select aria-label={`Sucursal de ${u.firstName} ${u.lastName}`} data-testid={`select-staff-branch-${u.id}`} value={value} disabled={busy} onChange={(e) => { setDrafts((s) => ({ ...s, [u.id]: Number(e.target.value) })); setRowErrors((s) => ({ ...s, [u.id]: '' })); }} className="h-10 min-w-[180px] flex-1 rounded-lg border border-input bg-background px-2 text-sm">
                  {branches.filter((b) => b.active || b.id === current).map((b) => <option key={b.id} value={b.id}>{b.name}{b.id === current ? ' (actual)' : ''}</option>)}
                </select>
                {dirty && <>
                  <Button size="sm" data-testid={`button-move-staff-${u.id}`} disabled={busy} onClick={() => setConfirm({ kind: 'move', user: u, branchId: value, self: false })}>{busy ? 'Moviendo…' : 'Mover'}</Button>
                  <Button size="sm" variant="ghost" data-testid={`button-revert-staff-${u.id}`} disabled={busy} onClick={() => setDrafts((s) => { const x = { ...s }; delete x[u.id]; return x; })}>Deshacer</Button>
                </>}
              </div>
              {rowErrors[u.id] && <p role="alert" data-testid={`text-staff-error-${u.id}`} className="mt-2 rounded-lg bg-[#fbe5d9] px-3 py-2 text-sm font-semibold text-[#a64a30] sm:ml-12">{rowErrors[u.id]}</p>}
            </li>;
          })}</ul>}
        <p className="border-t border-[#e3e6dc] p-4 text-xs text-[#71877e]">Las invitaciones nuevas heredan la sucursal de quien invita. Los dueños no se reasignan desde aquí.</p>
      </section>
    </div>

    <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
      <AlertDialogContent data-testid="dialog-confirm-branch">
        <AlertDialogHeader>
          <AlertDialogTitle>{confirm?.kind === 'deactivate' ? `Desactivar ${confirm.branch.name}` : confirm ? `Mover a ${confirm.user.firstName} ${confirm.user.lastName}` : ''}</AlertDialogTitle>
          <AlertDialogDescription>
            {confirm?.kind === 'deactivate'
              ? 'No podrá recibir personal ni órdenes nuevas. Solo es posible si no tiene personal asignado ni órdenes abiertas; el historial se conserva.'
              : confirm ? `Pasará de ${branchName(confirm.user.branchId)} a ${branchName(confirm.branchId)} y dejará de ver las órdenes de su sucursal anterior. Un trabajador con un servicio en curso debe finalizarlo antes de moverse.` : ''}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-confirm-cancel">Cancelar</AlertDialogCancel>
          <AlertDialogAction data-testid="button-confirm-accept" className={confirm?.kind === 'deactivate' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''} onClick={() => {
            if (!confirm) return;
            if (confirm.kind === 'deactivate') setActive(confirm.branch, false);
            else doMove(confirm.user, confirm.branchId, confirm.self);
            setConfirm(null);
          }}>{confirm?.kind === 'deactivate' ? 'Desactivar' : 'Confirmar cambio'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </main>;
}

export default BranchesPage;

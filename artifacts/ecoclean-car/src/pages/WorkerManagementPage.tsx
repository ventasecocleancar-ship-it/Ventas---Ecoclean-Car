import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Clipboard, Copy, Link2, LoaderCircle, Mail, Monitor, Plus, RefreshCw, ShieldCheck, UserRound, UsersRound, X } from 'lucide-react';
import {
  getGetWorkerTeamQueryKey,
  useCreateWorkerInvitation,
  useGetWorkerTeam,
  useRegenerateWorkerPairingLink,
  useRevokeWorkerDevice,
  type WorkerInvitation,
  type WorkerPairingLink,
  type WorkerTeamMember,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Form } from '@/components/ui/form';

type InviteValues = { firstName: string; lastName: string; email: string };
type LinkResult = WorkerInvitation | (WorkerPairingLink & { email?: string; displayName?: string });

function expiresLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}

function CopyButton({ value, label, testId, onCopied }: { value: string; label: string; testId: string; onCopied: (message: string) => void }) {
  return <Button type="button" data-testid={testId} variant="outline" onClick={async () => {
    try {
      await navigator.clipboard.writeText(value);
      onCopied(`${label} copiado.`);
    } catch {
      onCopied('No se pudo copiar automáticamente. Selecciona el enlace y cópialo manualmente.');
    }
  }} className="h-10 rounded-xl border-[#cbd9d1] bg-[#fbf8ef] text-xs font-bold text-[#285c4d]"><Copy size={14} /> Copiar {label.toLowerCase()}</Button>;
}

function PairingResult({ result, onCopied }: { result: LinkResult; onCopied: (message: string) => void }) {
  return <Card data-testid="card-worker-pairing-result" className="border-[#c6d9cc] bg-[#eaf3eb]">
    <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
      <div><CardTitle className="display-font text-lg text-[#173a32]">Enlace para la tablet listo</CardTitle><p className="mt-1 text-xs text-[#668279]">{result.displayName ?? result.email ?? 'Trabajador'} · vence {expiresLabel(result.expiresAt) ?? 'en 24 horas'}</p></div>
      <Link2 className="mt-1 text-[#2f9274]" size={19} />
    </CardHeader>
    <CardContent className="space-y-3">
      <div className="rounded-xl border border-[#d5e2d7] bg-[#faf8f0] p-3">
        <Label htmlFor="worker-pairing-url" className="text-[10px] font-bold uppercase tracking-wider text-[#668279]">Enlace privado · abrir en la tablet autorizada</Label>
        <Input id="worker-pairing-url" data-testid="input-worker-pairing-url" readOnly value={result.pairingUrl} className="mt-2 bg-white text-xs" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton value={result.pairingUrl} label="Enlace" testId="button-copy-worker-pairing-url" onCopied={onCopied} />
        <span className="rounded-lg bg-white px-3 py-2 font-mono text-sm font-bold tracking-[.18em] text-[#285c4d]">Código {result.pairingCode}</span>
      </div>
      <p className="text-[11px] leading-5 text-[#668279]">Este enlace es solo para vincular la tablet del trabajador; no se envía al cliente. Al usarlo, cualquier vínculo previo de ese trabajador queda revocado.</p>
      {'invitationUrl' in result && <a href={result.invitationUrl} target="_blank" rel="noreferrer" data-testid="link-worker-clerk-invitation" className="inline-flex items-center gap-2 text-xs font-bold text-[#1e6b58] underline"><Mail size={14} /> Abrir invitación de cuenta</a>}
    </CardContent>
  </Card>;
}

export function WorkerManagementPage() {
  const form = useForm<InviteValues>({ defaultValues: { firstName: '', lastName: '', email: '' } });
  const teamQuery = useGetWorkerTeam({ query: { queryKey: getGetWorkerTeamQueryKey(), refetchInterval: 20_000, retry: false } });
  const invite = useCreateWorkerInvitation();
  const regenerate = useRegenerateWorkerPairingLink();
  const revoke = useRevokeWorkerDevice();
  const [linkResult, setLinkResult] = useState<LinkResult | null>(null);
  const [feedback, setFeedback] = useState('');
  const workers = teamQuery.data ?? [];

  const refreshTeam = () => teamQuery.refetch();
  const onInvite = form.handleSubmit(values => {
    setFeedback('');
    invite.mutate({ data: { firstName: values.firstName.trim(), lastName: values.lastName.trim(), email: values.email.trim().toLowerCase() } }, {
      onSuccess: result => {
        setLinkResult(result);
        setFeedback('Invitación enviada. Comparte el enlace de tablet con el trabajador.');
        form.reset();
        void refreshTeam();
      },
      onError: error => setFeedback(error.message || 'No se pudo enviar la invitación. Revisa el correo o inténtalo nuevamente.'),
    });
  });
  const issuePairingLink = (worker: WorkerTeamMember) => {
    setFeedback('');
    regenerate.mutate({ userId: worker.id }, {
      onSuccess: result => {
        setLinkResult({ ...result, email: worker.email, displayName: worker.displayName });
        setFeedback('Se generó un enlace nuevo y se revocó la tablet anterior.');
        void refreshTeam();
      },
      onError: error => setFeedback(error.message || 'No se pudo generar el enlace.'),
    });
  };
  const revokeTablet = (worker: WorkerTeamMember) => {
    if (!window.confirm(`¿Revocar la tablet vinculada a ${worker.displayName}? Dejará de acceder a las órdenes.`)) return;
    revoke.mutate({ userId: worker.id }, {
      onSuccess: () => {
        setFeedback(`Tablet revocada para ${worker.displayName}.`);
        if (linkResult?.email === worker.email) setLinkResult(null);
        void refreshTeam();
      },
      onError: error => setFeedback(error.message || 'No se pudo revocar la tablet.'),
    });
  };

  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#668279]">Acceso independiente</p><h1 className="display-font mt-1 text-3xl font-bold text-[#173a32]">Trabajadores y tablets</h1><p className="mt-2 max-w-2xl text-sm text-[#789087]">Invita cada colaborador con su correo y genera un enlace de emparejamiento para una tablet autorizada.</p></div>
      <Button type="button" data-testid="button-refresh-worker-team" variant="outline" onClick={() => void refreshTeam()} disabled={teamQuery.isFetching} className="rounded-xl border-[#ccd9d1] bg-[#faf8f0] text-[#285c4d]"><RefreshCw size={15} className={teamQuery.isFetching ? 'animate-spin' : ''} /> Actualizar equipo</Button>
    </header>

    <section className="grid gap-5 xl:grid-cols-[.85fr_1.15fr]">
      <Card className="border-[#dfe2d8] bg-[#faf8f0]">
        <CardHeader><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e4efe9] text-[#1e6b58]"><UserRound size={18} /></span><div><CardTitle className="display-font text-lg text-[#173a32]">Invitar trabajador</CardTitle><p className="mt-1 text-xs text-[#789087]">La cuenta establece su propia contraseña en Clerk.</p></div></div></CardHeader>
        <CardContent>
          <Form {...form}><form onSubmit={onInvite} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="worker-first-name">Nombre</Label><Input id="worker-first-name" data-testid="input-worker-first-name" {...form.register('firstName', { required: 'Escribe el nombre.' })} className="mt-2 bg-white" maxLength={80} /></div>
              <div><Label htmlFor="worker-last-name">Apellido</Label><Input id="worker-last-name" data-testid="input-worker-last-name" {...form.register('lastName', { required: 'Escribe el apellido.' })} className="mt-2 bg-white" maxLength={80} /></div>
            </div>
            <div><Label htmlFor="worker-email">Correo individual</Label><Input id="worker-email" data-testid="input-worker-email" type="email" autoComplete="email" {...form.register('email', { required: 'Escribe el correo.' })} className="mt-2 bg-white" placeholder="trabajador@correo.cl" /></div>
            {Object.values(form.formState.errors).map(error => error?.message && <p key={error.message} role="alert" className="text-xs font-semibold text-[#a64a30]">{error.message}</p>)}
            <Button type="submit" data-testid="button-submit-worker-invite" disabled={invite.isPending} className="w-full rounded-xl bg-[#1e6b58] font-bold text-white hover:bg-[#285c4d]">{invite.isPending ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />} Enviar invitación y generar enlace</Button>
          </form></Form>
        </CardContent>
      </Card>
      <div className="space-y-4">
        {linkResult && <PairingResult result={linkResult} onCopied={setFeedback} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-[#173a32] p-4 text-[#fbf5e8]"><p className="text-xs text-[#a7c9bd]">Trabajadores</p><p className="display-font mt-1 text-3xl font-bold">{workers.length}</p></div>
          <div className="rounded-2xl bg-[#f4c957] p-4 text-[#173a32]"><p className="text-xs font-semibold opacity-70">Tablets vinculadas</p><p className="display-font mt-1 text-3xl font-bold">{workers.filter(worker => worker.deviceBound).length}</p></div>
          <div className="rounded-2xl border border-[#dfe2d8] bg-[#faf8f0] p-4 text-[#285c4d]"><p className="text-xs text-[#789087]">Invitaciones abiertas</p><p className="display-font mt-1 text-3xl font-bold">{workers.filter(worker => worker.status === 'INVITADO').length}</p></div>
        </div>
      </div>
    </section>

    {feedback && <div role="status" data-testid="status-worker-team-feedback" className="flex items-center justify-between gap-3 rounded-xl border border-[#cbded0] bg-[#edf5ee] px-4 py-3 text-xs font-semibold text-[#285c4d]"><span className="flex items-center gap-2"><Clipboard size={15} />{feedback}</span><button type="button" data-testid="button-dismiss-worker-feedback" onClick={() => setFeedback('')} aria-label="Cerrar aviso"><X size={15} /></button></div>}
    {teamQuery.isError && <div role="alert" data-testid="status-worker-team-error" className="rounded-xl border border-[#e8c7bc] bg-[#fff1eb] p-4 text-sm font-semibold text-[#a64a30]">No se pudo cargar el equipo. Actualiza la página o vuelve a ingresar.</div>}
    <Card className="border-[#dfe2d8] bg-[#faf8f0]">
      <CardHeader><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e4efe9] text-[#1e6b58]"><UsersRound size={18} /></span><div><CardTitle className="display-font text-lg text-[#173a32]">Equipo operativo</CardTitle><p className="mt-1 text-xs text-[#789087]">El supervisor administra accesos de tablet; ventas e informes siguen reservados para ADMIN.</p></div></div></CardHeader>
      <CardContent className="space-y-3">
        {teamQuery.isLoading ? <div className="flex items-center justify-center gap-2 rounded-xl bg-[#f1f2eb] p-8 text-sm text-[#668279]"><LoaderCircle size={17} className="animate-spin" />Cargando trabajadores…</div>
          : workers.length === 0 ? <div className="rounded-2xl border border-dashed border-[#cbd9cf] p-8 text-center"><Monitor className="mx-auto text-[#6a9b85]" size={24} /><p className="mt-3 text-sm font-bold text-[#355d50]">Aún no hay trabajadores invitados</p><p className="mt-1 text-xs text-[#789087]">Al crear la primera invitación, aquí verás su cuenta y vínculo de tablet.</p></div>
            : workers.map(worker => <article key={worker.id} data-testid={`row-worker-team-${worker.id}`} className="flex flex-col gap-3 rounded-2xl border border-[#e1e5dc] bg-[#fbf8ef] p-4 sm:flex-row sm:items-center">
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${worker.deviceBound ? 'bg-[#e4efe9] text-[#1e6b58]' : 'bg-[#fff0c9] text-[#906d19]'}`}><Monitor size={19} /></span>
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-bold text-[#355d50]">{worker.displayName}</p><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${worker.status === 'INVITADO' ? 'bg-[#fff0c9] text-[#906d19]' : 'bg-[#e4efe9] text-[#2d765e]'}`}>{worker.status === 'INVITADO' ? 'Invitación pendiente' : 'Cuenta activa'}</span></div><p className="mt-1 truncate text-xs text-[#789087]">{worker.email}</p><p className="mt-1 text-[11px] text-[#668279]">{worker.deviceBound ? `Vinculada · ${worker.deviceName ?? 'tablet'}` : worker.pairingExpiresAt ? `Esperando tablet · enlace vence ${expiresLabel(worker.pairingExpiresAt)}` : 'Sin tablet vinculada'}</p></div>
              <div className="flex flex-wrap gap-2">
                {worker.status === 'ACTIVO' && <Button type="button" data-testid={`button-generate-worker-link-${worker.id}`} disabled={regenerate.isPending} onClick={() => issuePairingLink(worker)} variant="outline" className="rounded-xl border-[#ccd9d1] text-xs font-bold text-[#285c4d]"><Link2 size={14} /> Generar enlace</Button>}
                {worker.deviceBound && <Button type="button" data-testid={`button-revoke-worker-device-${worker.id}`} disabled={revoke.isPending} onClick={() => revokeTablet(worker)} variant="outline" className="rounded-xl border-[#e8c7bc] text-xs font-bold text-[#a64a30]"><ShieldCheck size={14} /> Revocar tablet</Button>}
              </div>
            </article>)}
      </CardContent>
    </Card>
  </div>;
}

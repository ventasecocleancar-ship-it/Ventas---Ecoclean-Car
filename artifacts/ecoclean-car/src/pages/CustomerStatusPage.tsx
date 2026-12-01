import { useParams } from 'wouter';
import { Check, Clock3, Droplets, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  getGetCustomerOrderStatusQueryKey,
  useGetCustomerOrderStatus,
  type CustomerOrderStatus,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

const statusLabel: Record<string, string> = {
  INGRESADO: 'Vehículo ingresado',
  EN_SERVICIO: 'Servicio en curso',
  LISTO: 'Servicio finalizado',
  PENDIENTE_DE_PAGO: 'Pendiente de pago',
  PAGADO: 'Pago recibido',
  ENTREGADO: 'Vehículo entregado',
  ANULADO: 'Orden anulada',
};

function updateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'recién actualizado';
  return new Intl.DateTimeFormat('es-CL', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function ProgressStep({ label, complete, active }: { label: string; complete: boolean; active: boolean }) {
  return <div className="flex items-center gap-3">
    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${complete ? 'bg-[#1e6b58] text-white' : active ? 'bg-[#f4c957] text-[#173a32]' : 'bg-[#e7ebe3] text-[#8aa097]'}`}>{complete ? <Check size={15} /> : <span className="h-2 w-2 rounded-full bg-current" />}</span>
    <span className={`text-sm font-semibold ${complete || active ? 'text-[#285c4d]' : 'text-[#9aa9a1]'}`}>{label}</span>
  </div>;
}

function StatusContent({ status }: { status: CustomerOrderStatus }) {
  const stepIndex = status.status === 'INGRESADO' ? 0
    : status.status === 'EN_SERVICIO' ? 1
      : ['LISTO', 'PENDIENTE_DE_PAGO', 'PAGADO', 'ENTREGADO'].includes(status.status) ? 2
        : -1;
  const eta = status.estimatedFinishAt ? new Date(status.estimatedFinishAt) : null;
  const etaLabel = eta && !Number.isNaN(eta.getTime())
    ? new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' }).format(eta)
    : null;
  return <div className="space-y-5">
    <section className="rounded-3xl bg-[#173a32] p-6 text-[#fbf5e8] sm:p-8">
      <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#9ec6b8]">EcoClean Car · Seguimiento</p>
      <h1 data-testid="text-customer-status-title" className="display-font mt-3 text-3xl font-bold sm:text-4xl">{statusLabel[status.status] ?? 'Estado actualizado'}</h1>
      <p className="mt-3 max-w-xl text-sm leading-6 text-[#c6d9d0]">{status.serviceName}</p>
      <div className="mt-6 flex flex-wrap items-center gap-2 text-[11px] text-[#a7c9bd]"><RefreshCw size={13} /> Actualizado {updateTime(status.updatedAt)} · se revisa automáticamente cada 15 segundos</div>
    </section>
    <section className="rounded-2xl border border-[#dfe2d8] bg-[#faf8f0] p-5 sm:p-6">
      <h2 className="display-font text-lg font-bold text-[#173a32]">Avance del vehículo</h2>
      {stepIndex < 0 ? <div className="mt-5 rounded-xl bg-[#f1f2eb] p-4 text-sm text-[#668279]">{statusLabel[status.status] ?? 'El estado cambió. Contacta a EcoClean Car si necesitas ayuda.'}</div>
        : <div className="mt-5 space-y-5">
          <ProgressStep label="Entrada" complete={stepIndex > 0} active={stepIndex === 0} />
          <ProgressStep label="En puente" complete={stepIndex > 1} active={stepIndex === 1} />
          <ProgressStep label="Servicio finalizado" complete={stepIndex >= 2} active={stepIndex === 2} />
        </div>}
    </section>
    <section className="rounded-2xl border border-[#dfe2d8] bg-[#faf8f0] p-5 sm:p-6">
      <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#fff0c9] text-[#906d19]"><Clock3 size={19} /></span><div><p className="text-xs font-bold uppercase tracking-wide text-[#789087]">Hora estimada de término</p><p data-testid="text-customer-eta" className="display-font mt-1 text-xl font-bold text-[#173a32]">{status.serviceFinishedAt ? 'Servicio terminado' : status.status === 'INGRESADO' ? 'El equipo aún no inicia' : etaLabel ? `Hoy, ${etaLabel}` : 'Pendiente de configuración'}</p></div></div>
      {status.serviceStartedAt && <p className="mt-4 text-xs text-[#789087]">Inicio registrado a las {new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' }).format(new Date(status.serviceStartedAt))}.</p>}
    </section>
    <p className="flex items-start gap-2 px-1 text-[11px] leading-5 text-[#8aa097]"><ShieldCheck size={14} className="mt-0.5 shrink-0" /> Este enlace privado muestra solo el avance del servicio. No necesitas crear una cuenta.</p>
  </div>;
}

export function CustomerStatusPage() {
  const params = useParams<{ token: string }>();
  const token = params.token ?? '';
  const query = useGetCustomerOrderStatus(token, {
    query: {
      queryKey: getGetCustomerOrderStatusQueryKey(token),
      refetchInterval: 15_000,
      retry: false,
    },
  });

  return <main className="app-grid min-h-[100dvh] px-4 py-8 sm:px-6 sm:py-14">
    <div className="mx-auto max-w-xl">
      <header className="mb-7 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#1e6b58] text-[#f4c957]"><Droplets size={19} /></span><div><p className="display-font text-lg font-bold text-[#173a32]">EcoClean<span className="text-[#2f9274]">Car</span></p><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#789087]">Estado del servicio</p></div></header>
      {query.isLoading && <div className="flex min-h-64 flex-col items-center justify-center rounded-3xl border border-[#dfe2d8] bg-[#faf8f0] text-center"><LoaderCircle size={28} className="animate-spin text-[#2f9274]" /><p className="mt-4 text-sm font-semibold text-[#668279]">Cargando avance del vehículo…</p></div>}
       {query.isError && !query.isLoading && <div role="alert" data-testid="status-customer-link-error" className="rounded-3xl border border-[#e8c7bc] bg-[#fff8f4] p-7 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#f9e3d9] text-[#a64a30]"><Clock3 size={20} /></span><h1 className="display-font mt-4 text-2xl font-bold text-[#173a32]">No encontramos este enlace</h1><p className="mt-2 text-sm leading-6 text-[#789087]">Puede estar incompleto o vencido. Revisa el enlace de tu comprobante o contacta a EcoClean Car para generar uno nuevo.</p><Button type="button" data-testid="button-retry-customer-status" onClick={() => query.refetch()} variant="outline" className="mt-5 rounded-xl border-[#ccd9d1] text-[#285c4d]"><RefreshCw size={15} /> Intentar de nuevo</Button></div>}
      {query.data && <StatusContent status={query.data} />}
      <footer className="mt-7 text-center text-[10px] text-[#9aaba3]">EcoClean Car · Seguimiento seguro del servicio</footer>
    </div>
  </main>;
}

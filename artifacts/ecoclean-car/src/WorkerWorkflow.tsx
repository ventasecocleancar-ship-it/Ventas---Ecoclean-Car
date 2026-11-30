import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'wouter';
import { ArrowLeft, Check, Clock3, Copy, Droplets, LoaderCircle, RefreshCw, Users, Wrench } from 'lucide-react';
import {
  getGetCustomerOrderStatusQueryKey,
  getGetWorkerOrdersQueryKey,
  useFinishWorkerService,
  useGetCustomerOrderStatus,
  useGetWorkerOrders,
  useStartWorkerService,
  type WorkerOrder,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const queueKey = getGetWorkerOrdersQueryKey();
const durationLabel = (minutes: number | null) => minutes === null ? 'Por configurar' : `${minutes} min`;
const timeOf = (date: string | null) => date ? new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' }).format(new Date(date)) : null;
const elapsedLabel = (startedAt: string | null, now: number) => {
  if (!startedAt) return '—';
  const minutes = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 60000));
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
};

function WorkerJob({ job, now }: { job: WorkerOrder; now: number }) {
  const client = useQueryClient();
  const start = useStartWorkerService();
  const finish = useFinishWorkerService();
  const active = job.status === 'EN_SERVICIO';
  const [workerCount, setWorkerCount] = useState<1 | 2>(1);
  const [operatorName, setOperatorName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [message, setMessage] = useState('');
  const invalidate = () => client.invalidateQueries({ queryKey: queueKey });
  const submitStart = () => {
    if (!operatorName.trim() || (workerCount === 2 && !partnerName.trim())) {
      setMessage(workerCount === 2 ? 'Ingresa los nombres de ambos trabajadores.' : 'Ingresa el nombre del trabajador.');
      return;
    }
    setMessage('');
    start.mutate({ id: job.id, data: { workerCount, partnerName: workerCount === 2 ? partnerName.trim() : null } }, {
      onSuccess: invalidate,
      onError: () => setMessage('No se pudo iniciar el servicio. Actualiza la fila e inténtalo nuevamente.'),
    });
  };
  const submitFinish = () => {
    setMessage('');
    finish.mutate({ id: job.id }, {
      onSuccess: invalidate,
      onError: () => setMessage('No se pudo finalizar el servicio. Inténtalo nuevamente.'),
    });
  };
  return <Card data-testid={`card-worker-job-${job.id}`} className={`overflow-hidden border-[#dce2d8] bg-[#faf8f0] shadow-sm ${active ? 'border-l-4 border-l-[#d7a82e]' : ''}`}>
    <CardContent className="p-0">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e6e8df] px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-bold tracking-wide text-[#71877e]">{job.number}</span><span className="rounded-md bg-[#e9eee6] px-2 py-1 font-mono text-[11px] font-bold text-[#285c4d]">{job.plate}</span><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${active ? 'bg-[#fff0c9] text-[#906d19]' : 'bg-[#e4efe9] text-[#256b55]'}`}>{active ? 'En servicio' : 'En espera'}</span></div>
          <h3 className="mt-3 text-xl font-extrabold tracking-tight text-[#173a32]">{job.serviceName}</h3>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#71877e]"><span className="inline-flex items-center gap-1.5"><Clock3 size={14} />Estimada: {durationLabel(job.estimatedMinutes)}</span>{job.estimatedFinishAt && <span>Entrega estimada {timeOf(job.estimatedFinishAt)}</span>}</div>
        </div>
        {active && <div className="min-w-[122px] rounded-2xl bg-[#173a32] px-4 py-3 text-right text-[#fbf5e8]"><span className="block text-[9px] font-bold uppercase tracking-[.14em] text-[#9ec6b8]">Tiempo corriendo</span><strong data-testid={`text-worker-elapsed-${job.id}`} className="mt-1 block font-mono text-3xl tabular-nums">{elapsedLabel(job.serviceStartedAt, now)}</strong></div>}
      </div>
      <div className="px-5 py-4">
        {active ? <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 text-xs text-[#668279]"><Users size={16} className="mt-0.5 shrink-0 text-[#2f9274]" /><span><strong className="text-[#355d50]">{job.workerName || 'Equipo asignado'}</strong>{job.workerCount === 2 && job.workerPartnerName ? ` · ${job.workerPartnerName}` : ''}<span className="block mt-1">{job.workerCount === 2 ? 'Dos trabajadores' : 'Un trabajador'} · inicio {timeOf(job.serviceStartedAt)}</span></span></div>
          <Button type="button" data-testid={`button-finish-worker-job-${job.id}`} disabled={finish.isPending} onClick={submitFinish} className="h-12 rounded-xl bg-[#1e6b58] px-6 text-sm font-bold text-[#fbf5e8] hover:bg-[#285c4d]">{finish.isPending ? 'Finalizando…' : 'Finalizar servicio'} <Check className="ml-2" size={17} /></Button>
        </div> : <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="grid gap-3 sm:grid-cols-[minmax(160px,1fr)_minmax(160px,1fr)_190px]">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#789087]">Trabajador<Input data-testid={`input-worker-name-${job.id}`} value={operatorName} onChange={event => setOperatorName(event.target.value)} placeholder="Nombre del trabajador" className="mt-1.5 h-11 bg-[#fbf8ef] text-sm normal-case tracking-normal" /></label>
            <label className={`text-[10px] font-bold uppercase tracking-wider text-[#789087] ${workerCount === 1 ? 'opacity-45' : ''}`}>Segundo trabajador<Input data-testid={`input-worker-partner-${job.id}`} disabled={workerCount === 1} value={partnerName} onChange={event => setPartnerName(event.target.value)} placeholder="Nombre requerido" className="mt-1.5 h-11 bg-[#fbf8ef] text-sm normal-case tracking-normal" /></label>
            <div><span className="text-[10px] font-bold uppercase tracking-wider text-[#789087]">Equipo de trabajo</span><div className="mt-1.5 grid h-11 grid-cols-2 rounded-xl border border-[#dce2d8] bg-[#f3f4ec] p-1">{([1, 2] as const).map(count => <button type="button" key={count} data-testid={`button-worker-count-${job.id}-${count}`} onClick={() => setWorkerCount(count)} className={`rounded-lg text-xs font-bold transition-colors ${workerCount === count ? 'bg-[#173a32] text-[#fbf5e8]' : 'text-[#668279]'}`}>{count} {count === 1 ? 'persona' : 'personas'}</button>)}</div></div>
          </div>
          <Button type="button" data-testid={`button-start-worker-job-${job.id}`} disabled={start.isPending} onClick={submitStart} className="h-12 rounded-xl bg-[#e9bd49] px-6 font-bold text-[#173a32] hover:bg-[#f0cb68]">{start.isPending ? 'Iniciando…' : 'Iniciar servicio'} <Wrench className="ml-2" size={16} /></Button>
        </div>}
        {message && <p data-testid={`status-worker-job-${job.id}`} className="mt-3 rounded-lg bg-[#fff0e8] px-3 py-2 text-xs font-semibold text-[#a64a30]">{message}</p>}
      </div>
    </CardContent>
  </Card>;
}

export function WorkerPage() {
  const query = useGetWorkerOrders({ query: { queryKey: queueKey, refetchInterval: 8000, retry: false } });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const jobs = query.data ?? [];
  const waiting = jobs.filter(job => job.status === 'INGRESADO');
  const active = jobs.filter(job => job.status === 'EN_SERVICIO');
  return <main className="min-h-[100dvh] bg-[#f1f1e7] px-4 py-5 sm:px-7 sm:py-8">
    <div className="mx-auto max-w-6xl">
      <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <Link href="/dashboard" data-testid="link-worker-back-portal" className="inline-flex items-center gap-2 text-xs font-bold text-[#668279] hover:text-[#1e6b58]"><ArrowLeft size={15} /> Portal EcoClean</Link>
        <span className="inline-flex items-center gap-2 rounded-full border border-[#d4ddd2] bg-[#f8f7ee] px-3 py-2 text-[10px] font-bold uppercase tracking-[.14em] text-[#668279]"><span className="h-2 w-2 animate-pulse rounded-full bg-[#4d9d7b]" /> Tablet de operación</span>
      </header>
      <div className="mb-8 grid gap-5 md:grid-cols-[1fr_auto] md:items-end">
        <div><p className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.2em] text-[#71877e]"><Droplets size={14} className="text-[#2f9274]" /> Sucursal Vitacura · operación en vivo</p><h1 className="display-font text-4xl font-bold tracking-[-.05em] text-[#173a32] sm:text-5xl">Pulso de la fila<span className="text-[#d2a42d]">.</span></h1><p className="mt-2 max-w-xl text-sm text-[#71877e]">Un vehículo a la vez. Registra el inicio y deja que el reloj siga su curso.</p></div>
        <div className="flex gap-2"><div className="rounded-2xl border border-[#dce2d8] bg-[#faf8f0] px-5 py-3"><span className="block text-[9px] font-bold uppercase tracking-wider text-[#8aa097]">Esperando</span><strong data-testid="text-worker-waiting-count" className="display-font text-2xl text-[#285c4d]">{waiting.length.toString().padStart(2, '0')}</strong></div><div className="rounded-2xl border border-[#dce2d8] bg-[#faf8f0] px-5 py-3"><span className="block text-[9px] font-bold uppercase tracking-wider text-[#8aa097]">En servicio</span><strong data-testid="text-worker-active-count" className="display-font text-2xl text-[#a17b1e]">{active.length.toString().padStart(2, '0')}</strong></div></div>
      </div>
      {query.isLoading ? <div className="space-y-3" aria-label="Cargando fila"><div className="h-48 animate-pulse rounded-2xl bg-[#e2e6dc]" /><div className="h-48 animate-pulse rounded-2xl bg-[#e2e6dc]" /></div> : query.isError ? <div data-testid="status-worker-error" className="rounded-2xl border border-[#e7c5b8] bg-[#fff1eb] p-8 text-center"><p className="font-bold text-[#9f523b]">No pudimos cargar la fila de trabajo.</p><p className="mt-1 text-xs text-[#9a7569]">Revisa la conexión de la sucursal y vuelve a intentar.</p><Button type="button" data-testid="button-worker-retry" onClick={() => query.refetch()} variant="outline" className="mt-4 border-[#d9b3a5] text-[#8f503c]"><RefreshCw size={14} className="mr-2" /> Reintentar</Button></div> : <>
        {active.length > 0 && <section className="mb-8"><div className="mb-3 flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#d5a62d]" /><h2 className="text-xs font-extrabold uppercase tracking-[.16em] text-[#355d50]">En servicio <span className="ml-1 font-medium text-[#8aa097]">· {active.length}</span></h2></div><div className="space-y-3">{active.map(job => <WorkerJob key={job.id} job={job} now={now} />)}</div></section>}
        <section><div className="mb-3 flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#4d9d7b]" /><h2 className="text-xs font-extrabold uppercase tracking-[.16em] text-[#355d50]">Próximos vehículos <span className="ml-1 font-medium text-[#8aa097]">· {waiting.length}</span></h2></div>
          {waiting.length ? <div className="space-y-3">{waiting.map(job => <WorkerJob key={job.id} job={job} now={now} />)}</div> : <div data-testid="empty-worker-queue" className="rounded-2xl border border-dashed border-[#cbd8cb] bg-[#f8f8ef] px-6 py-12 text-center"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#e4efe9] text-[#2f9274]"><Check size={21} /></div><h3 className="mt-4 text-base font-bold text-[#285c4d]">La fila está al día</h3><p className="mt-1 text-xs text-[#789087]">Los nuevos vehículos aparecerán aquí automáticamente.</p></div>}
        </section>
      </>}
      <p className="mt-7 text-center text-[10px] text-[#8aa097]">Actualización automática cada 8 segundos</p>
    </div>
  </main>;
}

export function TrackingPage() {
  const { token = '' } = useParams<{ token: string }>();
  const query = useGetCustomerOrderStatus(token, { query: { queryKey: getGetCustomerOrderStatusQueryKey(token), enabled: Boolean(token), refetchInterval: 15000, retry: false } });
  const status = query.data;
  const active = status?.status === 'EN_SERVICIO';
  const complete = Boolean(status?.serviceFinishedAt || ['LISTO', 'PENDIENTE_DE_PAGO', 'PAGADO', 'ENTREGADO'].includes(status?.status ?? ''));
  return <main className="app-grid flex min-h-[100dvh] items-center justify-center px-4 py-8">
    <div className="w-full max-w-xl">
      <div className="mb-8 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#1e6b58] text-[#f8f1de]"><Droplets size={20} /></span><span className="display-font text-lg font-bold text-[#173a32]">EcoClean<span className="text-[#2f9274]">Car</span></span></div>
      {query.isLoading ? <div className="animate-pulse rounded-[28px] border border-[#dfe2d8] bg-[#faf8f0] p-8"><div className="h-3 w-28 rounded bg-[#dce4da]" /><div className="mt-5 h-8 w-3/4 rounded bg-[#dce4da]" /><div className="mt-8 h-28 rounded-2xl bg-[#e8ede4]" /></div> : query.isError || !status ? <div data-testid="status-tracking-invalid" className="rounded-[28px] border border-[#e4ded1] bg-[#faf8f0] p-8 text-center shadow-sm"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#f4e6d7] text-[#a64a30]"><Droplets size={20} /></div><h1 className="display-font mt-5 text-2xl font-bold text-[#173a32]">{query.isError ? 'No pudimos consultar el estado' : 'Este enlace no está disponible'}</h1><p className="mt-2 text-sm leading-6 text-[#71877e]">{query.isError ? 'Comprueba tu conexión e intenta nuevamente.' : 'Revisa el enlace o solicita uno actualizado en la sucursal.'}</p>{query.isError && <Button data-testid="button-tracking-retry" onClick={() => query.refetch()} variant="outline" className="mt-5 border-[#ccd9d1] text-[#285c4d]"><RefreshCw size={15} className="mr-2" /> Intentar de nuevo</Button>}</div> : <div data-testid="card-customer-tracking" className="overflow-hidden rounded-[28px] border border-[#dfe2d8] bg-[#faf8f0] shadow-[0_24px_80px_rgba(27,73,59,.12)]">
        <div className="bg-[#173a32] px-7 py-8 text-[#fbf5e8] sm:px-9"><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#9ec6b8]">Seguimiento de servicio</p><h1 data-testid="text-tracking-service" className="display-font mt-3 text-3xl font-bold tracking-tight">{status.serviceName}</h1><p className="mt-2 text-xs text-[#a7c9bd]">Estado actualizado en tiempo real</p></div>
        <div className="p-7 sm:p-9"><div className="flex items-center gap-4"><span className={`grid h-12 w-12 place-items-center rounded-2xl ${complete ? 'bg-[#dcecf3] text-[#21627a]' : active ? 'bg-[#fff0c9] text-[#906d19]' : 'bg-[#e4efe9] text-[#256b55]'}`}>{complete ? <Check /> : active ? <Wrench /> : <LoaderCircle className="animate-spin" />}</span><div><span data-testid="status-tracking-progress" className="text-lg font-extrabold text-[#285c4d]">{complete ? 'Servicio finalizado' : active ? 'Estamos trabajando en tu vehículo' : 'Tu servicio está en fila'}</span><p className="mt-1 text-xs text-[#789087]">{complete ? `Finalizado${timeOf(status.serviceFinishedAt) ? ` a las ${timeOf(status.serviceFinishedAt)}` : ''}` : active ? 'El equipo está avanzando con el servicio.' : 'Te avisaremos cuando el trabajo comience.'}</p></div></div>
          <div className="mt-7 grid gap-3 sm:grid-cols-2">{status.estimatedMinutes !== null && <div className="rounded-2xl bg-[#eaf1e8] p-4"><span className="text-[10px] font-bold uppercase tracking-wider text-[#789087]">Duración estimada</span><strong data-testid="text-tracking-estimate" className="mt-2 block text-xl font-bold text-[#285c4d]">{durationLabel(status.estimatedMinutes)}</strong></div>}{status.estimatedFinishAt && !complete && <div className="rounded-2xl bg-[#fff3d8] p-4"><span className="text-[10px] font-bold uppercase tracking-wider text-[#8b762e]">Hora estimada</span><strong data-testid="text-tracking-eta" className="mt-2 block text-xl font-bold text-[#725c1b]">{timeOf(status.estimatedFinishAt)}</strong></div>}</div>
          <p className="mt-6 border-t border-[#e5e7de] pt-4 text-center text-[10px] text-[#8aa097]">Estado sincronizado {timeOf(status.updatedAt)}</p>
        </div>
      </div>}
    </div>
  </main>;
}

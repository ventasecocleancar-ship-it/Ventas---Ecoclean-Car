import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useForm } from 'react-hook-form';
import {
  ArrowDownToLine,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  RefreshCw,
  ShieldCheck,
  Timer,
  Users,
  Waves,
} from 'lucide-react';
import {
  getGetCurrentUserQueryKey,
  getGetWorkerOrdersQueryKey,
  useFinishWorkerService,
  useGetCurrentUser,
  useGetWorkerOrders,
  useStartWorkerService,
  UserRole,
  type WorkerOrder,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Form } from '@/components/ui/form';

type StartFormValues = {
  workerCount: 1 | 2;
  partnerName: string;
};

function durationClock(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return [hours, minutes, remainder].map(value => String(value).padStart(2, '0')).join(':');
}

function localTime(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' }).format(date);
}

function LiveTimer({ order, now }: { order: WorkerOrder; now: number }) {
  if (!order.serviceStartedAt) {
    const label = order.status === 'EN_SERVICIO'
      ? 'Esta orden no tiene una hora de inicio registrada'
      : order.estimatedMinutes ? `${order.estimatedMinutes} min estimados` : 'Tiempo estimado por configurar';
    return <div className={`mt-4 flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold ${order.status === 'EN_SERVICIO' ? 'bg-[#fff0e8] text-[#a64a30]' : 'bg-[#eef3ed] text-[#668279]'}`}><Clock3 size={15} />{label}</div>;
  }
  const started = new Date(order.serviceStartedAt).getTime();
  const elapsedSeconds = Number.isFinite(started) ? Math.max(0, Math.floor((now - started) / 1000)) : 0;
  const estimatedEnd = order.estimatedFinishAt ? new Date(order.estimatedFinishAt).getTime() : null;
  const remaining = estimatedEnd === null ? null : Math.ceil((estimatedEnd - now) / 60_000);
  const progress = order.estimatedMinutes && order.estimatedMinutes > 0
    ? Math.min(100, Math.max(3, (elapsedSeconds / (order.estimatedMinutes * 60)) * 100))
    : null;
  const overdue = remaining !== null && remaining < 0;
  return <div className="mt-4 rounded-2xl border border-[#284f43] bg-[#173a32] p-4 text-[#fbf5e8]">
    <div className="flex items-center justify-between gap-3">
      <div><p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#93b8aa]">Cronómetro activo</p><p data-testid={`text-worker-timer-${order.id}`} className="mono mt-1 text-3xl font-bold tracking-wide tabular-nums">{durationClock(elapsedSeconds)}</p></div>
      <div className={`grid h-11 w-11 place-items-center rounded-xl ${overdue ? 'bg-[#a64a30] text-white' : 'bg-[#f4c957] text-[#173a32]'}`}><Timer size={20} /></div>
    </div>
    {progress !== null && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/15"><div className={`h-full rounded-full transition-[width] ${overdue ? 'bg-[#f09a7c]' : 'bg-[#f4c957]'}`} style={{ width: `${progress}%` }} /></div>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <span className="text-[#c6d9d0]">Inició {localTime(order.serviceStartedAt)}</span>
      {remaining === null
        ? <span className="font-semibold text-[#f4d979]">ETA pendiente de configurar</span>
        : <span className={`font-bold ${overdue ? 'text-[#ffb198]' : 'text-[#f4d979]'}`}>{overdue ? `Atrasado ${Math.abs(remaining)} min` : remaining === 0 ? 'Menos de 1 min' : `${remaining} min restantes`}{localTime(order.estimatedFinishAt) ? ` · ETA ${localTime(order.estimatedFinishAt)}` : ''}</span>}
    </div>
  </div>;
}

function WorkerOrderCard({
  order,
  now,
  startOrderId,
  setStartOrderId,
  onFinish,
  finishPending,
  onStart,
  startPending,
  startForm,
  actionError,
  setActionError,
  canResolveLegacy,
}: {
  order: WorkerOrder;
  now: number;
  startOrderId: number | null;
  setStartOrderId: (id: number | null) => void;
  onFinish: (id: number) => void;
  finishPending: boolean;
  onStart: (id: number, values: StartFormValues) => void;
  startPending: boolean;
  startForm: ReturnType<typeof useForm<StartFormValues>>;
  actionError: string;
  setActionError: (value: string) => void;
  canResolveLegacy: boolean;
}) {
  const active = order.status === 'EN_SERVICIO';
  const activeWithoutStart = active && !order.serviceStartedAt;
  const formValues = startForm.watch();
  const isStartingThisOrder = startOrderId === order.id;
  const estimatedEnd = order.estimatedFinishAt ? new Date(order.estimatedFinishAt) : null;
  const estimateLabel = estimatedEnd && !Number.isNaN(estimatedEnd.getTime())
    ? new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' }).format(estimatedEnd)
    : null;

  return <Card data-testid={`card-worker-order-${order.id}`} className={`overflow-hidden rounded-2xl border bg-[#faf8f0] ${active ? 'border-[#d6aa3b] shadow-[0_12px_32px_rgba(30,58,48,.1)]' : 'border-[#dfe2d8]'}`}>
    <CardContent className="p-0">
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono rounded-md bg-[#173a32] px-2.5 py-1 text-xs font-bold text-[#f4d979]">{order.number}</span>
              <span className="mono rounded-md bg-[#eee9de] px-2 py-1 text-xs font-semibold text-[#75877e]">{order.plate}</span>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${active ? 'bg-[#fff0c9] text-[#906d19]' : 'bg-[#e4efe9] text-[#256b55]'}`}>{active ? 'En puente' : 'Esperando inicio'}</span>
            </div>
            <h2 data-testid={`text-worker-customer-${order.id}`} className="display-font mt-3 text-xl font-bold text-[#173a32]">{order.customer}</h2>
            <p className="mt-1 text-sm leading-5 text-[#668279]">{order.serviceName}</p>
          </div>
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#e4efe9] text-[#2f9274]"><Waves size={23} /></div>
        </div>
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <div className="flex items-center gap-2 rounded-xl bg-[#f1f2eb] px-3 py-2.5 text-[#668279]"><Users size={15} /><span>{active && order.workerCount ? `${order.workerCount} colaborador${order.workerCount === 1 ? '' : 'es'}` : 'Equipo pendiente de asignar'}</span></div>
          <div className="flex items-center gap-2 rounded-xl bg-[#f1f2eb] px-3 py-2.5 text-[#668279]"><Clock3 size={15} /><span>{active ? `Entrega estimada ${estimateLabel ?? 'por configurar'}` : order.estimatedMinutes ? `${order.estimatedMinutes} min estimados` : 'Estimación pendiente'}</span></div>
        </div>
        {active && <div className="text-[11px] text-[#789087]">{order.workerName ?? 'Colaborador'}{order.workerPartnerName ? ` · ${order.workerPartnerName}` : ''}</div>}
        <LiveTimer order={order} now={now} />
        {actionError && isStartingThisOrder && <p role="alert" data-testid="status-worker-action-error" className="rounded-xl border border-[#e8c7bc] bg-[#fff1eb] px-3 py-2 text-xs font-semibold text-[#a64a30]">{actionError}</p>}
        {active && activeWithoutStart && <div data-testid={`status-worker-legacy-order-${order.id}`} className="rounded-xl border border-[#e8c7bc] bg-[#fff1eb] p-3 text-xs leading-5 text-[#9c523d]">{canResolveLegacy ? <>Falta la hora de inicio de esta orden anterior. <Link href={`/orders/${order.id}`} className="font-bold underline">Revisar y devolver a la fila</Link> para comenzar un registro correcto.</> : 'Falta la hora de inicio de esta orden anterior. Avisa al supervisor antes de continuar.'}</div>}
        {active && !activeWithoutStart
          ? <Button type="button" data-testid={`button-finish-worker-order-${order.id}`} disabled={finishPending} onClick={() => onFinish(order.id)} className="h-12 w-full rounded-xl bg-[#1e6b58] text-sm font-bold text-white hover:bg-[#285c4d]">{finishPending ? 'Finalizando…' : 'Finalizar servicio'} <CheckCircle2 size={18} /></Button>
          : !active && isStartingThisOrder
            ? <Form {...startForm}>
              <form onSubmit={startForm.handleSubmit(values => onStart(order.id, values))} className="space-y-4 rounded-2xl border border-[#dce4d9] bg-[#f5f5ed] p-4">
                <fieldset>
                  <legend className="mb-2 text-xs font-bold text-[#355d50]">¿Cuántos trabajarán en este vehículo?</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {[1, 2].map(value => <label key={value} className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm font-bold ${formValues.workerCount === value ? 'border-[#4d9d7b] bg-[#e4efe9] text-[#285c4d]' : 'border-[#dfe2d8] bg-white text-[#668279]'}`}>
                      <input type="radio" name="workerCount" value={value} checked={formValues.workerCount === value} onChange={() => { startForm.setValue('workerCount', value as 1 | 2); setActionError(''); }} className="accent-[#1e6b58]" />
                      {value} colaborador{value === 1 ? '' : 'es'}
                    </label>)}
                  </div>
                </fieldset>
                {formValues.workerCount === 2 && <div><Label htmlFor={`worker-partner-${order.id}`}>Nombre del segundo colaborador</Label><Input id={`worker-partner-${order.id}`} data-testid={`input-worker-partner-${order.id}`} {...startForm.register('partnerName')} maxLength={120} required placeholder="Nombre y apellido" className="mt-2 h-11 bg-white" /></div>}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button type="submit" data-testid={`button-start-worker-order-${order.id}`} disabled={startPending} className="h-12 flex-1 rounded-xl bg-[#173a32] font-bold text-white hover:bg-[#285c4d]">{startPending ? 'Iniciando…' : 'Iniciar servicio'} <ArrowDownToLine size={17} /></Button>
                  <Button type="button" data-testid={`button-cancel-start-${order.id}`} variant="outline" onClick={() => { setStartOrderId(null); setActionError(''); startForm.reset({ workerCount: 1, partnerName: '' }); }} className="h-12 rounded-xl border-[#ccd9d1] text-[#668279]">Volver</Button>
                </div>
              </form>
            </Form>
            : !active && <Button type="button" data-testid={`button-open-start-${order.id}`} onClick={() => { setStartOrderId(order.id); setActionError(''); startForm.reset({ workerCount: 1, partnerName: '' }); }} className="h-12 w-full rounded-xl bg-[#1e6b58] text-sm font-bold text-white hover:bg-[#285c4d]">Iniciar servicio <ArrowDownToLine size={17} /></Button>}
      </div>
    </CardContent>
  </Card>;
}

export function WorkerTabletPage() {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const [startOrderId, setStartOrderId] = useState<number | null>(null);
  const [actionError, setActionError] = useState('');
  const currentUser = useGetCurrentUser({ query: { queryKey: getGetCurrentUserQueryKey(), retry: false } });
  const ordersQuery = useGetWorkerOrders({
    query: { queryKey: getGetWorkerOrdersQueryKey(), refetchInterval: 8_000, retry: false },
  });
  const start = useStartWorkerService();
  const finish = useFinishWorkerService();
  const startForm = useForm<StartFormValues>({ defaultValues: { workerCount: 1, partnerName: '' } });
  const orders = ordersQuery.data ?? [];
  const waitingOrders = orders.filter(order => order.status === 'INGRESADO');
  const activeOrders = orders.filter(order => order.status === 'EN_SERVICIO');
  const canResolveLegacy = currentUser.data?.role === UserRole.ADMIN || currentUser.data?.role === UserRole.SUPERVISOR;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshOrders = () => ordersQuery.refetch();
  const invalidateWorkerViews = () => {
    queryClient.invalidateQueries({ queryKey: getGetWorkerOrdersQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetCurrentUserQueryKey() });
  };
  const startService = (id: number, values: StartFormValues) => {
    const partnerName = values.workerCount === 2 ? values.partnerName.trim() : '';
    if (values.workerCount === 2 && !partnerName) {
      setActionError('Escribe el nombre del segundo colaborador.');
      return;
    }
    setActionError('');
    start.mutate({ id, data: { workerCount: values.workerCount, partnerName: partnerName || null } }, {
      onSuccess: () => {
        setStartOrderId(null);
        startForm.reset({ workerCount: 1, partnerName: '' });
        invalidateWorkerViews();
      },
      onError: () => setActionError('No se pudo iniciar. Actualiza la cola y revisa si alguien ya comenzó este servicio.'),
    });
  };
  const finishService = (id: number) => {
    if (!window.confirm('¿Confirmas que el servicio terminó? El cronómetro se cerrará y no se puede reabrir.')) return;
    finish.mutate({ id }, {
      onSuccess: () => invalidateWorkerViews(),
      onError: () => setActionError('No se pudo finalizar el servicio. Actualiza la cola e inténtalo otra vez.'),
    });
  };

  return <main className="relative min-h-[100dvh] overflow-hidden bg-[#f3f1e8] text-[#173a32]">
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none">
      <div className="absolute -left-20 top-[18%] -rotate-[28deg] whitespace-nowrap text-[clamp(1.7rem,5vw,4rem)] font-extrabold tracking-[.35em] text-[#173a32]/[.035]">ECOCLEAN CAR · USO INTERNO · ECOCLEAN CAR · USO INTERNO</div>
      <div className="absolute -left-20 top-[68%] -rotate-[28deg] whitespace-nowrap text-[clamp(1.7rem,5vw,4rem)] font-extrabold tracking-[.35em] text-[#173a32]/[.035]">ECOCLEAN CAR · USO INTERNO · ECOCLEAN CAR · USO INTERNO</div>
    </div>
    <div className="relative z-20 mx-auto max-w-7xl px-4 py-5 sm:px-7 sm:py-8 lg:px-10">
      <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#173a32] text-[#f4c957]"><Waves size={21} /></span><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#668279]">EcoClean Car · Operación</p><h1 className="display-font text-2xl font-bold sm:text-3xl">Tablet del trabajador</h1></div></div>
        <div className="flex items-center gap-2">
          {currentUser.data && <span className="hidden rounded-full border border-[#d9e0d5] bg-[#faf8f0] px-3 py-2 text-xs font-semibold text-[#668279] sm:inline-flex"><ShieldCheck size={15} className="mr-2" />{currentUser.data.displayName}</span>}
          <Button type="button" data-testid="button-refresh-worker-queue" onClick={refreshOrders} disabled={ordersQuery.isFetching} variant="outline" className="h-10 rounded-xl border-[#ccd9d1] bg-[#faf8f0] font-bold text-[#285c4d]"><RefreshCw size={15} className={ordersQuery.isFetching ? 'animate-spin' : ''} /><span className="hidden sm:inline">Actualizar</span></Button>
          {currentUser.data?.role !== UserRole.OPERADOR && <Link href="/dashboard" data-testid="link-worker-exit" className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[#668279] hover:bg-[#e5e9df]"><ArrowLeft size={15} /> <span className="hidden sm:inline">Volver al portal</span><span className="sm:hidden">Portal</span></Link>}
        </div>
      </header>
      <section className="mb-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl bg-[#173a32] p-4 text-[#fbf5e8] sm:p-5"><p className="text-xs font-semibold text-[#a7c9bd]">Esperando inicio</p><p data-testid="metric-worker-waiting" className="display-font mt-1 text-3xl font-bold">{waitingOrders.length}</p></div>
        <div className="rounded-2xl bg-[#f4c957] p-4 text-[#173a32] sm:p-5"><p className="text-xs font-semibold opacity-75">En servicio</p><p data-testid="metric-worker-active" className="display-font mt-1 text-3xl font-bold">{activeOrders.length}</p></div>
        <div className="flex items-center gap-3 rounded-2xl border border-[#dfe2d8] bg-[#faf8f0] p-4 sm:p-5"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e4efe9] text-[#2f9274]"><Timer size={19} /></span><div><p className="text-xs font-semibold text-[#668279]">Cronómetro</p><p className="mt-1 text-xs font-bold text-[#355d50]">Inicia una vez. Sin pausa ni reinicio.</p></div></div>
      </section>
      {ordersQuery.isError && <div role="alert" data-testid="status-worker-load-error" className="mb-5 rounded-xl border border-[#e8c7bc] bg-[#fff1eb] px-4 py-3 text-sm font-semibold text-[#a64a30]">No se pudo cargar la cola. Revisa la conexión y vuelve a actualizar.</div>}
      {actionError && startOrderId === null && <div role="alert" data-testid="status-worker-action-error-global" className="mb-5 rounded-xl border border-[#e8c7bc] bg-[#fff1eb] px-4 py-3 text-sm font-semibold text-[#a64a30]">{actionError}<button type="button" data-testid="button-dismiss-worker-error" onClick={() => setActionError('')} className="ml-3 underline">Cerrar</button></div>}
      {ordersQuery.isLoading ? <div className="grid gap-4 lg:grid-cols-2"><div className="h-72 animate-pulse rounded-2xl bg-[#e1e4da]" /><div className="h-72 animate-pulse rounded-2xl bg-[#e1e4da]" /></div>
        : orders.length === 0 ? <div className="rounded-3xl border border-dashed border-[#c7d9cd] bg-[#faf8f0] px-5 py-16 text-center"><span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#e4efe9] text-[#2f9274]"><CheckCircle2 size={25} /></span><h2 className="display-font mt-5 text-2xl font-bold text-[#173a32]">Todo al día</h2><p className="mt-2 text-sm text-[#789087]">Cuando el supervisor registre una orden, aparecerá aquí automáticamente.</p><p className="mt-5 text-[10px] text-[#9aaba3]">Última revisión: {new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(ordersQuery.dataUpdatedAt ? new Date(ordersQuery.dataUpdatedAt) : new Date(now))}</p></div>
        : <div className="space-y-8">
          {activeOrders.length > 0 && <section><div className="mb-4 flex items-end justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#9b771c]">Trabajo en curso</p><h2 className="display-font mt-1 text-xl font-bold text-[#173a32]">En puente <span className="ml-1 text-base font-semibold text-[#8aa097]">({activeOrders.length})</span></h2></div><span className="flex items-center gap-2 text-[10px] font-semibold text-[#668279]"><span className="h-2 w-2 animate-pulse rounded-full bg-[#d19d2f]" />Cola actualizada automáticamente</span></div><div className="grid gap-4 xl:grid-cols-2">{activeOrders.map(order => <WorkerOrderCard key={order.id} order={order} now={now} startOrderId={startOrderId} setStartOrderId={setStartOrderId} onFinish={finishService} finishPending={finish.isPending} onStart={startService} startPending={start.isPending} startForm={startForm} actionError={actionError} setActionError={setActionError} canResolveLegacy={canResolveLegacy} />)}</div></section>}
          <section><div className="mb-4 flex items-end justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#668279]">Nuevos ingresos</p><h2 className="display-font mt-1 text-xl font-bold text-[#173a32]">Esperando inicio <span className="ml-1 text-base font-semibold text-[#8aa097]">({waitingOrders.length})</span></h2></div><span className="text-[10px] text-[#8aa097]">Ingreso más antiguo primero</span></div>
            {waitingOrders.length === 0 ? <div className="rounded-2xl border border-dashed border-[#d8e1d8] bg-[#faf8f0] p-6 text-center text-sm text-[#789087]">No hay vehículos esperando.</div> : <div className="grid gap-4 xl:grid-cols-2">{waitingOrders.map(order => <WorkerOrderCard key={order.id} order={order} now={now} startOrderId={startOrderId} setStartOrderId={setStartOrderId} onFinish={finishService} finishPending={finish.isPending} onStart={startService} startPending={start.isPending} startForm={startForm} actionError={actionError} setActionError={setActionError} canResolveLegacy={canResolveLegacy} />)}</div>}
          </section>
        </div>}
      <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-[#dfe2d8] pt-4 text-[10px] text-[#8aa097]"><span>EcoClean Car · Registro automático de acciones</span><span>Los tiempos se guardan aunque cierres esta pantalla</span></footer>
    </div>
  </main>;
}

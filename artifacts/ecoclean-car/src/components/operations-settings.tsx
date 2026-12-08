import { useEffect, useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetBranchSettingsQueryKey, getGetServicesQueryKey, useGetBranchSettings,
  useGetCurrentUser, useGetServices, useUpdateBranchSettings, useUpdateService,
  type Service, type BranchSettings,
} from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Link } from 'wouter';

export function EditBranchLocationButton() {
  const account = useGetCurrentUser();
  const [open, setOpen] = useState(false);
  if (account.data?.role !== 'ADMIN') return null;
  return <>
    <Button type="button" variant="outline" data-testid="button-edit-branch-location"
      onClick={() => setOpen(true)} className="shrink-0 rounded-xl border-[#ccd9d1] px-3 text-xs font-bold text-[#285c4d]">
      Editar ubicación
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto bg-[#f3f1e8] text-[#173a32] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Editar ubicación de la sucursal</DialogTitle>
          <DialogDescription>Los cambios del ADMIN se reflejan en el sistema del supervisor y en la tablet.</DialogDescription>
        </DialogHeader>
        <BranchSettingsCard />
        <Button asChild variant="outline" className="w-full border-[#cbd9cf] text-[#285c4d]">
          <Link href="/branches" onClick={() => setOpen(false)}>Gestionar sucursales y asignar supervisores</Link>
        </Button>
      </DialogContent>
    </Dialog>
  </>;
}

export function EditServiceTimesButton() {
  const account = useGetCurrentUser();
  const [open, setOpen] = useState(false);
  if (account.data?.role !== 'ADMIN') return null;
  return <div className="mb-5">
    <Button type="button" data-testid="button-dashboard-edit-times" onClick={() => setOpen(true)}
      className="h-12 w-full rounded-xl bg-[#1e6b58] font-bold text-white hover:bg-[#285c4d] sm:w-auto">
      Editar tiempos de servicio
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto bg-[#f3f1e8] text-[#173a32] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Editar tiempos de servicio</DialogTitle>
          <DialogDescription>Cambia los minutos de cada servicio y pulsa Guardar. Solo ADMIN puede editarlos.</DialogDescription>
        </DialogHeader>
        <ServiceTimesCard />
      </DialogContent>
    </Dialog>
  </div>;
}

export function BranchName() {
  const query = useGetBranchSettings({ query: { queryKey: getGetBranchSettingsQueryKey(), refetchInterval: 15_000, retry: false } });
  return <>{query.data?.name ?? 'Sucursal'}</>;
}

export function BranchSettingsCard() {
  const idPrefix = useId();
  const query = useGetBranchSettings({ query: { queryKey: getGetBranchSettingsQueryKey(), retry: false, refetchInterval: 15_000 } });
  const account = useGetCurrentUser();
  const canEdit = account.data?.role === 'ADMIN';
  const save = useUpdateBranchSettings();
  const client = useQueryClient();
  const [form, setForm] = useState<BranchSettings>({ name: '', address: '' });
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (query.data && !dirty) setForm(query.data);
  }, [query.data, dirty]);
  function submit(event: FormEvent) {
    event.preventDefault();
    setNotice('');
    save.mutate({ data: { id: form.id, name: form.name.trim(), address: form.address.trim() } }, {
      onSuccess: data => {
        client.setQueryData(getGetBranchSettingsQueryKey(), data);
        setForm(data);
        setDirty(false);
        setNotice('Sucursal guardada. La tablet se actualizará automáticamente en hasta 15 segundos.');
      },
      onError: () => setNotice('No se pudo guardar la sucursal. Verifica tu conexión y tu acceso ADMIN.'),
    });
  }
  return <Card className="border-[#dfe2d8] bg-[#faf8f0]">
    <CardHeader><CardTitle className="text-lg text-[#173a32]">Sucursal activa</CardTitle>
      <p className="text-xs text-[#71877e]">Esta es tu sucursal de trabajo. El ADMIN asigna la ubicación de cada supervisor y trabajador desde Sucursales.</p>
    </CardHeader>
    <CardContent>
      {account.data && !canEdit && <p data-testid="status-branch-readonly" className="mb-4 rounded-lg bg-[#e4efe9] p-3 text-xs text-[#285c4d]">Vista de solo lectura. El ADMIN puede cambiar esta ubicación desde el botón “Editar ubicación”.</p>}
      {query.isError ? <p role="alert">No se pudo cargar la sucursal. <button onClick={() => query.refetch()} className="underline">Reintentar</button></p> :
        <form onSubmit={submit} className="space-y-4">
          <div><Label htmlFor={`${idPrefix}-branch-name`}>Nombre de la sucursal</Label>
            <Input id={`${idPrefix}-branch-name`} data-testid="input-branch-name" required maxLength={100} disabled={!canEdit || query.isLoading || save.isPending} value={form.name} onChange={e => { setDirty(true); setForm({ ...form, name: e.target.value }); }} className="mt-2" /></div>
          <div><Label htmlFor={`${idPrefix}-branch-address`}>Dirección</Label>
            <Input id={`${idPrefix}-branch-address`} data-testid="input-branch-address" maxLength={250} disabled={!canEdit || query.isLoading || save.isPending} value={form.address} onChange={e => { setDirty(true); setForm({ ...form, address: e.target.value }); }} className="mt-2" /></div>
          {canEdit && <Button type="submit" data-testid="button-save-branch" disabled={save.isPending || !dirty || !form.name.trim()} className="bg-[#1e6b58] text-white">{save.isPending ? 'Guardando…' : 'Guardar sucursal'}</Button>}
        </form>}
      {notice && <p role="status" className="mt-3 text-sm text-[#285c4d]">{notice}</p>}
    </CardContent>
  </Card>;
}

export function ServiceTimesCard() {
  const account = useGetCurrentUser();
  const services = useGetServices({ query: { queryKey: getGetServicesQueryKey(), retry: false, refetchInterval: 5_000, refetchOnWindowFocus: true } });
  if (account.data?.role !== 'ADMIN') return null;
  return <Card className="mb-5 border-[#dfe2d8] bg-[#faf8f0]">
    <CardHeader><CardTitle className="text-lg text-[#173a32]">Tiempos de servicio</CardTitle>
      <p className="text-sm text-[#71877e]">Define los minutos para una persona según el tamaño del vehículo. Las nuevas órdenes llevan el tiempo correspondiente a la tablet.</p>
      <p className="text-xs text-[#71877e]">No cambia órdenes ya creadas ni reinicia servicios en curso. Con dos trabajadores se aplica el ajuste automático de tiempo.</p>
    </CardHeader>
    <CardContent className="space-y-3">
      {services.isLoading && <p>Cargando tiempos…</p>}
      {services.isError && <p role="alert">No se pudieron cargar los servicios. <button className="underline" onClick={() => services.refetch()}>Reintentar</button></p>}
      {services.data?.filter(service => service.active).map(service => <ServiceTimeRow key={service.id} service={service} />)}
      {services.data?.filter(service => service.active).length === 0 && <p>No hay servicios activos. Agrégalos desde Servicios.</p>}
    </CardContent>
  </Card>;
}

const serviceTimeSizes = [
  { key: 'estimatedMinutesSmall' as const, label: 'Pequeño / Citycar' },
  { key: 'estimatedMinutesMedium' as const, label: 'Mediano / Sedán' },
  { key: 'estimatedMinutesLarge' as const, label: 'Grande / SUV' },
];

export function ServiceTimeRow({ service, compact = false }: { service: Service; compact?: boolean }) {
  const getMinutes = () => ({
    estimatedMinutesSmall: service.estimatedMinutesSmall?.toString() ?? '',
    estimatedMinutesMedium: service.estimatedMinutesMedium?.toString() ?? '',
    estimatedMinutesLarge: service.estimatedMinutesLarge?.toString() ?? '',
  });
  const [minutes, setMinutes] = useState(getMinutes);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const save = useUpdateService();
  const client = useQueryClient();
  useEffect(() => {
    if (!dirty) setMinutes(getMinutes());
  }, [service.estimatedMinutesSmall, service.estimatedMinutesMedium, service.estimatedMinutesLarge, dirty]);
  function submit(event: FormEvent) {
    event.preventDefault();
    const values = {
      estimatedMinutesSmall: minutes.estimatedMinutesSmall.trim() ? Number(minutes.estimatedMinutesSmall) : null,
      estimatedMinutesMedium: minutes.estimatedMinutesMedium.trim() ? Number(minutes.estimatedMinutesMedium) : null,
      estimatedMinutesLarge: minutes.estimatedMinutesLarge.trim() ? Number(minutes.estimatedMinutesLarge) : null,
    };
    if (Object.values(values).some(value => value !== null && (!Number.isInteger(value) || value < 1 || value > 1440))) {
      setNotice('Cada tiempo debe ser un número entero entre 1 y 1.440 minutos.');
      return;
    }
    setNotice('');
    save.mutate({ id: service.id, data: values }, {
      onSuccess: updated => {
        client.setQueryData<Service[]>(getGetServicesQueryKey(), current =>
          current?.map(item => item.id === updated.id ? updated : item));
        setMinutes({
          estimatedMinutesSmall: updated.estimatedMinutesSmall?.toString() ?? '',
          estimatedMinutesMedium: updated.estimatedMinutesMedium?.toString() ?? '',
          estimatedMinutesLarge: updated.estimatedMinutesLarge?.toString() ?? '',
        });
        setDirty(false);
        client.invalidateQueries({ queryKey: getGetServicesQueryKey() });
        setNotice('Tiempos guardados para nuevas órdenes.');
      },
      onError: () => setNotice('No se pudo guardar el tiempo. Inténtalo nuevamente.'),
    });
  }
  return <form onSubmit={submit} className="space-y-3 rounded-xl border border-[#dfe2d8] p-3">
    {!compact && <div><p className="text-sm font-bold text-[#355d50]">{service.name}</p><p className="mt-1 text-xs text-[#71877e]">Minutos para una persona</p></div>}
    <div className="grid grid-cols-3 gap-2">
      {serviceTimeSizes.map(size => <div key={size.key} className="min-w-0">
        <Label htmlFor={`service-time-${service.id}-${size.key}`} className="text-[10px]">{size.label} · min</Label>
        <Input id={`service-time-${service.id}-${size.key}`} data-testid={`input-service-time-${service.id}-${size.key}`} className="mt-1 min-w-0 px-2" type="number" min={1} max={1440} step={1} placeholder="—" value={minutes[size.key]} disabled={save.isPending} onChange={e => { setDirty(true); setMinutes(current => ({ ...current, [size.key]: e.target.value })); setNotice(''); }} />
      </div>)}
    </div>
    <Button type="submit" data-testid={`button-save-service-time-${service.id}`} disabled={!dirty || save.isPending} className="bg-[#1e6b58] text-white">{save.isPending ? 'Guardando…' : 'Guardar tiempos'}</Button>
    {notice && <p role="status" className="mt-2 text-xs text-[#285c4d]">{notice}</p>}
    {compact && <p className="mt-2 text-[10px] text-[#71877e]">Solo ADMIN · Se aplica según el tamaño a nuevas órdenes y llega a la tablet.</p>}
  </form>;
}

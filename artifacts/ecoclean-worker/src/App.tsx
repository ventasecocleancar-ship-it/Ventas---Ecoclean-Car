import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ClerkProvider, SignIn, SignUp, useAuth, useClerk, useUser } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import {
  getGetCurrentUserQueryKey,
  useAddWorkerPartner,
  useFinishWorkerService,
  useGetCurrentUser,
  useGetBranchSettings,
  getGetBranchSettingsQueryKey,
  useGetWorkerOrders,
  useGetWorkerShift,
  getGetWorkerShiftQueryKey,
  usePairWorkerDevice,
  useStartWorkerService,
} from '@workspace/api-client-react';
import type { WorkerOrder } from '@workspace/api-client-react';
import {
  Activity,
  ArrowRight,
  CarFront,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  KeyRound,
  LoaderCircle,
  LogOut,
  MonitorSmartphone,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Timer,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { Link, Redirect, Route, Switch, Router as WouterRouter, useLocation } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { WorkerShiftPanel } from '@/components/WorkerShiftPanel';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 10_000 },
  },
});
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const deviceStorageKey = (userId: string) => `ecoclean.worker.device.${userId}`;
const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/ecoclean-logo.png`,
  },
  variables: {
    colorPrimary: '#315e50',
    colorForeground: '#203c34',
    colorMutedForeground: '#687c73',
    colorDanger: '#b94f43',
    colorBackground: '#fffdf7',
    colorInput: '#fffdf7',
    colorInputForeground: '#203c34',
    colorNeutral: '#203c34',
    fontFamily: 'DM Sans, sans-serif',
    borderRadius: '0.8rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-[#fffdf7] rounded-2xl w-[440px] max-w-full overflow-hidden shadow-lg',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-[#203c34] font-bold',
    headerSubtitle: 'text-[#687c73]',
    socialButtonsBlockButtonText: 'text-[#203c34] font-semibold',
    formFieldLabel: 'text-[#315e50] font-semibold',
    footerActionLink: 'text-[#315e50] font-semibold',
    footerActionText: 'text-[#687c73]',
    dividerText: 'text-[#687c73]',
    identityPreviewEditButton: 'text-[#315e50]',
    formFieldSuccessText: 'text-[#315e50]',
    alertText: 'text-[#8e3931]',
    logoBox: 'h-16',
    logoImage: 'h-16 w-44 object-contain',
    socialButtonsBlockButton: 'border-[#cfdbd3] bg-[#fffdf7] rounded-xl',
    formButtonPrimary: 'bg-[#315e50] hover:bg-[#24483d] rounded-xl',
    formFieldInput: 'border-[#cfdbd3] bg-[#fffdf7] rounded-xl',
    footerAction: 'border-t border-[#e0e7df]',
    dividerLine: 'bg-[#d8e0d8]',
    alert: 'bg-[#fbefeb] border-[#eac5bd]',
    otpCodeFieldInput: 'border-[#cfdbd3] bg-[#fffdf7] rounded-lg',
    formFieldRow: 'gap-2',
    main: 'gap-4',
  },
};

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY for the EcoClean worker portal.');
}

function stripBase(path: string) {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || '/' : path;
}

function AuthCacheBoundary({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const client = useQueryClient();
  const [cacheOwner, setCacheOwner] = useState<string | null | undefined>(undefined);
  const userId = auth.userId ?? null;
  useEffect(() => {
    if (!auth.isLoaded) return;
    if (cacheOwner !== userId) {
      client.clear();
      setCacheOwner(userId);
    }
  }, [auth.isLoaded, userId, cacheOwner, client]);
  // Do not mount queries until the previous account's cache has been cleared.
  // Clearing after children mount aborts their first /me request mid-flight.
  if (!auth.isLoaded || cacheOwner !== userId) return <LoadingScreen label="Preparando acceso" />;
  return <>{children}</>;
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex shrink-0 items-center" aria-label="EcoClean Car">
      <img src={`${basePath}/ecoclean-logo.png`} alt="EcoClean Car" width={817} height={250} className={`object-contain ${compact ? 'h-12 w-32' : 'h-14 w-40'}`} />
    </div>
  );
}

function SignOutButton({ className = '' }: { className?: string }) {
  const { signOut } = useClerk();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const leave = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    client.clear();
    try {
      await signOut({ redirectUrl: basePath || '/' });
    } catch {
      setBusy(false);
      setError('No se pudo cerrar la sesión. Intenta nuevamente.');
    }
  };
  return (
    <div>
      <button
        type="button"
        onClick={leave}
        disabled={busy}
        data-testid="button-sign-out"
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:opacity-60 ${className}`}
      >
        {busy ? <LoaderCircle className="size-4 animate-spin" /> : <LogOut size={17} />}
        Cerrar sesión
      </button>
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}

function TopBar({ userName }: { userName?: string }) {
  return (
    <header className="sticky top-0 z-20 border-b border-[#dce5da] bg-[#f8f7ef]/95 backdrop-blur-md">
      <div className="mx-auto flex min-h-[76px] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-7 lg:px-10">
        <Link href="/" className="flex items-center gap-3 text-[#25483d] no-underline" data-testid="link-brand-home">
          <BrandMark />
        </Link>
        <div className="flex items-center gap-3">
          {userName && <span className="hidden text-sm font-medium text-[#62766d] sm:block" data-testid="text-worker-name">{userName}</span>}
          <SignOutButton className="border border-[#cfdbd3] bg-[#fffdf7] text-[#315e50] hover:bg-[#edf2e8]" />
        </div>
      </div>
    </header>
  );
}

function HomePage() {
  const auth = useAuth();
  return (
    <main className="eco-grid relative min-h-[100dvh] overflow-hidden bg-[#f4f2e8] text-[#203c34]">
      <div className="absolute -right-40 top-[-9rem] size-[34rem] rounded-full border-[1px] border-[#d7e1c2] opacity-70" aria-hidden="true" />
      <div className="absolute -right-12 top-[-4rem] size-[24rem] rounded-full border-[1px] border-[#d7e1c2] opacity-70" aria-hidden="true" />
      <div className="relative mx-auto flex min-h-[100dvh] max-w-[1440px] flex-col px-5 sm:px-9 lg:px-14">
        <header className="flex h-[86px] items-center justify-between">
          <BrandMark />
          <nav aria-label="Acceso" className="flex items-center gap-2">
            {!auth.isLoaded ? (
              <div className="h-10 w-28 animate-pulse rounded-xl bg-[#e5e8db]" aria-label="Cargando acceso" />
            ) : auth.isSignedIn ? (
              <Link href="/worker" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#315e50] px-5 text-sm font-bold text-[#fffdf7] no-underline transition hover:bg-[#24483d]" data-testid="link-enter-worker">
                Abrir portal <ArrowRight size={16} />
              </Link>
            ) : (
              <>
                <Link href="/sign-in" className="rounded-xl px-4 py-3 text-sm font-semibold text-[#315e50] no-underline hover:bg-[#e8ecdf]" data-testid="link-sign-in">Ingresar</Link>
                <Link href="/sign-up" className="rounded-xl bg-[#315e50] px-5 py-3 text-sm font-bold text-[#fffdf7] no-underline transition hover:bg-[#24483d]" data-testid="link-sign-up">Crear acceso</Link>
              </>
            )}
          </nav>
        </header>

        <section className="grid flex-1 items-center gap-12 pb-14 pt-8 lg:grid-cols-[1.08fr_.92fr] lg:gap-16 lg:pb-20">
          <div className="enter-rise relative z-10 max-w-[680px]">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#d2dfc0] bg-[#eaf0dc] px-3.5 py-2 text-[11px] font-bold uppercase tracking-[.17em] text-[#426551]">
              <Sparkles size={14} /> Herramienta de operación
            </div>
            <h1 className="max-w-[720px] text-[clamp(3.15rem,8vw,7.5rem)] font-bold leading-[.91] tracking-[-.075em] text-[#203c34]">
              El cuidado<br />en <span className="text-[#739348]">movimiento.</span>
            </h1>
            <p className="mt-8 max-w-[500px] text-lg leading-8 text-[#5d7269] sm:text-xl">
              Cada vehículo, cada detalle, a tiempo. La mesa de trabajo para el equipo EcoClean Car.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-3">
              {auth.isSignedIn ? (
                <Link href="/worker" className="inline-flex min-h-[58px] items-center gap-3 rounded-2xl bg-[#315e50] px-7 text-base font-bold text-[#fffdf7] no-underline shadow-[0_10px_24px_rgba(49,94,80,.18)] transition hover:-translate-y-0.5 hover:bg-[#24483d]" data-testid="link-home-worker">
                  Ir a la cola de trabajo <ArrowRight size={18} />
                </Link>
              ) : (
                <>
                  <Link href="/sign-in" className="inline-flex min-h-[58px] items-center gap-3 rounded-2xl bg-[#315e50] px-7 text-base font-bold text-[#fffdf7] no-underline shadow-[0_10px_24px_rgba(49,94,80,.18)] transition hover:-translate-y-0.5 hover:bg-[#24483d]" data-testid="link-home-signin">
                    Acceso de trabajadores <ArrowRight size={18} />
                  </Link>
                  <span className="px-2 text-sm text-[#77877c]">Solo personal EcoClean</span>
                </>
              )}
            </div>
            <div className="mt-14 flex items-center gap-4 border-t border-[#d7ded0] pt-6 text-sm text-[#65776d]">
              <ShieldCheck size={19} className="text-[#76914d]" />
              <span>Entorno privado para equipos de operación</span>
            </div>
          </div>

          <div className="enter-rise-delay relative mx-auto w-full max-w-[580px] lg:mr-0">
            <div className="absolute -left-6 top-10 z-10 hidden rounded-2xl border border-[#d6dfcf] bg-[#fffdf7] p-4 shadow-[0_16px_50px_rgba(32,60,52,.1)] sm:block">
              <div className="flex items-center gap-3">
                <span className="relative flex size-3"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[#8cad55] opacity-50" /><span className="relative inline-flex size-3 rounded-full bg-[#789b49]" /></span>
                <span className="font-mono-ui text-[10px] font-bold uppercase tracking-[.12em] text-[#41624e]">En vivo · turno activo</span>
              </div>
            </div>
            <div className="relative overflow-hidden rounded-[2rem] border border-[#d7e0d4] bg-[#e3e9d7] p-5 shadow-[0_32px_80px_rgba(36,67,55,.13)] sm:p-8">
              <div className="absolute -right-14 -top-20 size-64 rounded-full border border-[#cad6bc]" />
              <div className="absolute -right-4 -top-10 size-44 rounded-full border border-[#cad6bc]" />
              <div className="relative flex items-center justify-between">
                <div>
                  <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[.16em] text-[#76886e]">EcoClean · operaciones</p>
                  <h2 className="mt-2 text-2xl font-bold tracking-[-.04em] text-[#25483d]">Tu turno, claro.</h2>
                </div>
                <div className="grid size-12 place-items-center rounded-2xl bg-[#315e50] text-[#d7eb9c]"><Activity size={23} /></div>
              </div>
              <div className="relative mt-8 space-y-3">
                <div className="rounded-2xl border border-[#d6dfd0] bg-[#fffdf7] p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[.1em] text-[#708178]"><Radio size={14} className="text-[#82a44e]" /> En servicio</span>
                    <span className="font-mono-ui text-[11px] text-[#77904d]">AHORA</span>
                  </div>
                  <div className="mt-4 flex items-end justify-between gap-3">
                    <div><p className="text-lg font-bold text-[#25483d]">Lavado exterior</p><p className="mt-1 font-mono-ui text-[12px] tracking-[.08em] text-[#708178]">KJ·4821 · SUV</p></div>
                    <span className="font-mono-ui text-xl font-bold tabular text-[#315e50]">08:42</span>
                  </div>
                  <div className="mt-4 flex h-1.5 overflow-hidden rounded-full bg-[#e8ede5]"><span className="w-[62%] rounded-full bg-[#9ab863]" /></div>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center gap-4 rounded-2xl bg-[#315e50] p-4 text-[#f8f7ef]">
                  <div><p className="text-xs font-semibold text-[#d3dfc7]">Siguiente en cola</p><p className="mt-1 font-bold">Interior completo</p><p className="mt-1 font-mono-ui text-[11px] text-[#c5d4c2]">PR·1906</p></div>
                  <div className="grid size-11 place-items-center rounded-xl bg-[#426e5d]"><ChevronRight size={22} /></div>
                </div>
              </div>
              <div className="relative mt-7 flex items-center justify-between border-t border-[#cad5c4] pt-5 text-xs text-[#6d8074]">
                <span className="flex items-center gap-2"><Users size={15} /> Equipo coordinado</span>
                <span className="font-mono-ui tracking-[.1em]">01 — 03</span>
              </div>
            </div>
            <div className="absolute -bottom-7 -right-3 hidden size-24 rounded-full border-[12px] border-[#d7eb9c] sm:block" aria-hidden="true" />
          </div>
        </section>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#d7ded0] py-5 text-xs text-[#738178]">
          <span>EcoClean Car · Operaciones</span><span>Precisión en cada servicio</span>
        </footer>
      </div>
    </main>
  );
}

function WorkerHomeRoute() {
  const auth = useAuth();
  if (new URLSearchParams(window.location.search).has('__clerk_ticket')) {
    return <Redirect to={`/sign-up${window.location.search}`} />;
  }
  if (!auth.isLoaded) return <LoadingScreen label="Verificando sesión" />;
  return auth.isSignedIn ? <Redirect to="/worker" /> : <HomePage />;
}

function AccessGate({ children, requireDevice = false }: { children: ReactNode; requireDevice?: boolean }) {
  const auth = useAuth();
  const [location] = useLocation();
  const userQueryKey = useMemo(() => [...getGetCurrentUserQueryKey(), auth.userId ?? 'signed-out'], [auth.userId]);
  const currentUser = useGetCurrentUser({
    query: { enabled: auth.isLoaded && !!auth.isSignedIn, queryKey: userQueryKey },
  });
  if (!auth.isLoaded || (auth.isSignedIn && currentUser.isLoading)) return <LoadingScreen label="Verificando acceso" />;
  if (!auth.isSignedIn) return <Redirect to="/" />;
  if (currentUser.isError) return <ErrorScreen title="No pudimos verificar tu acceso" detail="Comprueba tu conexión e inténtalo de nuevo." onRetry={() => currentUser.refetch()} />;
  if (currentUser.data?.role !== 'OPERADOR') return <DeniedPage />;
  if (requireDevice && !localStorage.getItem(deviceStorageKey(auth.userId ?? ''))) {
    if (location !== '/pair') return <Redirect to="/pair" />;
  }
  return <>{children}</>;
}

function DeniedPage() {
  const auth = useAuth();
  const { user } = useUser();
  const { signOut } = useClerk();
  const [busy, setBusy] = useState(false);
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-[#f4f2e8] px-5 py-12">
      <section className="w-full max-w-lg rounded-[2rem] border border-[#dce4d9] bg-[#fffdf7] p-8 text-center shadow-[0_24px_64px_rgba(32,60,52,.08)] sm:p-10">
        <div className="mx-auto grid size-16 place-items-center rounded-2xl bg-[#f4e7d9] text-[#925a35]"><ShieldCheck size={30} /></div>
        <p className="mt-7 font-mono-ui text-[10px] font-bold uppercase tracking-[.18em] text-[#879185]">Acceso restringido</p>
        <h1 className="mt-3 text-3xl font-bold tracking-[-.05em] text-[#203c34]">Este portal es solo para operadores.</h1>
        <p className="mt-4 leading-7 text-[#687c73]">Este tablet solo acepta una cuenta <strong>OPERADOR</strong>. Si entraste como supervisor o administrador, cierra sesión e inicia con el correo del trabajador; si aún no tiene acceso, el supervisor debe invitarlo desde la sección Trabajadores.</p>
        <p className="mt-3 break-all text-sm font-semibold text-[#315e50]">Cuenta actual: {user?.primaryEmailAddress?.emailAddress ?? 'Verificando correo…'}</p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link href="/" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-[#cfdbd3] px-5 font-semibold text-[#315e50] no-underline hover:bg-[#f1f4eb]" data-testid="link-denied-home">Volver al inicio</Link>
          <button type="button" disabled={busy || !auth.isLoaded} onClick={async () => { setBusy(true); await signOut({ redirectUrl: basePath || '/' }); }} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#315e50] px-5 font-bold text-white disabled:opacity-60" data-testid="button-denied-signout">{busy ? <LoaderCircle size={17} className="animate-spin" /> : <LogOut size={17} />} Cerrar sesión</button>
        </div>
      </section>
    </main>
  );
}

function PairPage() {
  const auth = useAuth();
  const [location, setLocation] = useLocation();
  const query = new URLSearchParams(window.location.search);
  const queryCode = query.get('code') ?? query.get('pairingCode');
  const [pairingCode, setPairingCode] = useState(() => queryCode ?? sessionStorage.getItem('ecoclean.worker.pending-pair-code') ?? '');
  const [deviceName, setDeviceName] = useState('Tablet de operación');
  const [error, setError] = useState('');
  const pairDevice = usePairWorkerDevice();
  const client = useQueryClient();
  useEffect(() => {
    if (queryCode) sessionStorage.setItem('ecoclean.worker.pending-pair-code', queryCode);
  }, [queryCode]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const code = pairingCode.trim().toUpperCase();
    const name = deviceName.trim();
    if (code.length < 8 || code.length > 24) {
      setError('El código debe tener entre 8 y 24 caracteres.');
      return;
    }
    if (name.length < 2 || name.length > 80) {
      setError('El nombre del tablet debe tener entre 2 y 80 caracteres.');
      return;
    }
    pairDevice.mutate(
      { data: { pairingCode: code, deviceName: name } },
      {
        onSuccess: (device) => {
          if (!auth.userId) return;
          localStorage.setItem(deviceStorageKey(auth.userId), device.deviceToken);
          sessionStorage.removeItem('ecoclean.worker.pending-pair-code');
          client.clear();
          setLocation('/worker');
        },
        onError: () => setError('No se pudo enlazar. Revisa el código o solicita uno nuevo a tu supervisor.'),
      },
    );
  };
  if (location !== '/pair') return null;
  return (
    <AccessGate>
      <main className="eco-grid min-h-[100dvh] bg-[#f4f2e8] px-4 py-8 text-[#203c34] sm:px-8 sm:py-12">
        <div className="mx-auto max-w-[1050px]">
          <TopBar />
          <div className="grid items-start gap-8 pt-9 lg:grid-cols-[.86fr_1.14fr] lg:pt-14">
            <section className="pt-2">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full bg-[#e6edda] px-3 py-2 font-mono-ui text-[10px] font-bold uppercase tracking-[.14em] text-[#52704d]"><KeyRound size={13} /> Configuración del dispositivo</div>
              <h1 className="text-4xl font-bold leading-[1.02] tracking-[-.06em] sm:text-5xl">Un paso y este tablet es tuyo.</h1>
              <p className="mt-5 max-w-[420px] text-base leading-7 text-[#66786e]">Enlaza el dispositivo con tu cuenta de operador. El código es de un solo uso y lo emite tu supervisor.</p>
              <div className="mt-8 space-y-4">
                <div className="flex gap-3 text-sm text-[#596f63]"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#dce9c8] font-mono-ui text-xs font-bold">01</span><span className="pt-1">Pide un código de enlace vigente a tu supervisor.</span></div>
                <div className="flex gap-3 text-sm text-[#596f63]"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#dce9c8] font-mono-ui text-xs font-bold">02</span><span className="pt-1">Introduce el código y asigna un nombre a este tablet.</span></div>
                <div className="flex gap-3 text-sm text-[#596f63]"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#dce9c8] font-mono-ui text-xs font-bold">03</span><span className="pt-1">Quedará listo para recibir la cola de servicios.</span></div>
              </div>
            </section>
            <section className="rounded-[2rem] border border-[#dbe3d7] bg-[#fffdf7] p-6 shadow-[0_20px_60px_rgba(32,60,52,.08)] sm:p-9">
              <div className="flex items-start justify-between gap-4">
                <div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[.15em] text-[#82917f]">Enlace seguro</p><h2 className="mt-2 text-2xl font-bold tracking-[-.04em]">Vincular dispositivo</h2></div>
                <div className="grid size-12 place-items-center rounded-2xl bg-[#315e50] text-[#d7eb9c]"><MonitorSmartphone size={24} /></div>
              </div>
              <form onSubmit={submit} className="mt-8 space-y-5">
                <div>
                  <label htmlFor="pairing-code" className="mb-2 block text-sm font-bold text-[#315e50]">Código de enlace</label>
                  <input id="pairing-code" type="text" autoComplete="one-time-code" inputMode="text" maxLength={24} value={pairingCode} onChange={(e) => setPairingCode(e.target.value.toUpperCase())} placeholder="Ej. EC-7K4P2M" required data-testid="input-pairing-code" className="min-h-[58px] w-full rounded-xl border border-[#cfdad0] bg-[#fdfcf6] px-4 font-mono-ui text-lg font-bold uppercase tracking-[.13em] text-[#203c34] placeholder:font-normal placeholder:tracking-[.08em] placeholder:text-[#a4afa2]" />
                  <p className="mt-2 text-xs leading-5 text-[#819087]">Entre 8 y 24 caracteres. El código se consume al enlazar.</p>
                </div>
                <div>
                  <label htmlFor="device-name" className="mb-2 block text-sm font-bold text-[#315e50]">Nombre de este tablet</label>
                  <input id="device-name" type="text" maxLength={80} value={deviceName} onChange={(e) => setDeviceName(e.target.value)} required data-testid="input-device-name" className="min-h-[54px] w-full rounded-xl border border-[#cfdad0] bg-[#fdfcf6] px-4 text-base text-[#203c34]" />
                </div>
                {error && <div role="alert" data-testid="status-pair-error" className="flex items-start gap-2 rounded-xl border border-[#edcbc1] bg-[#fbefeb] p-3 text-sm leading-5 text-[#8e3931]"><CircleAlert size={18} className="mt-0.5 shrink-0" />{error}</div>}
                <button type="submit" disabled={pairDevice.isPending} data-testid="button-pair-device" className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-[#315e50] px-5 font-bold text-white transition hover:bg-[#24483d] disabled:cursor-not-allowed disabled:opacity-60">
                  {pairDevice.isPending ? <><LoaderCircle size={18} className="animate-spin" /> Enlazando...</> : <>Enlazar este tablet <ArrowRight size={18} /></>}
                </button>
              </form>
              <p className="mt-5 flex items-center justify-center gap-2 text-xs text-[#8a978d]"><ShieldCheck size={14} /> El token del dispositivo se guarda localmente en este tablet.</p>
            </section>
          </div>
        </div>
      </main>
    </AccessGate>
  );
}

function formatClock(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function formatTime(value: string | null) {
  if (!value) return 'ETA pendiente';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'ETA pendiente';
  return new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' }).format(date);
}

function elapsedFrom(startedAt: string | null, now: number) {
  if (!startedAt) return 0;
  const timestamp = new Date(startedAt).getTime();
  return Number.isNaN(timestamp) ? 0 : Math.floor((now - timestamp) / 1000);
}

function StatusPill({ status }: { status: string }) {
  const active = status === 'EN_SERVICIO';
  const finished = status === 'LISTO' || status === 'ENTREGADO';
  const text = active ? 'En servicio' : finished ? 'Finalizado' : 'En espera';
  return <span data-testid={`status-order-${status.toLowerCase()}`} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold ${active ? 'bg-[#e8efd9] text-[#4f703c]' : finished ? 'bg-[#e8ede9] text-[#63766d]' : 'bg-[#f2e8d8] text-[#916a32]'}`}><span className={`size-1.5 rounded-full ${active ? 'bg-[#7c9d4a]' : finished ? 'bg-[#85948b]' : 'bg-[#c3994f]'}`} />{text}</span>;
}

function OrderCard({
  order,
  now,
  onStart,
  onAddPartner,
  onFinish,
  busy,
  startDisabled,
}: {
  order: WorkerOrder;
  now: number;
  onStart: (id: number, workerCount: 1 | 2, partnerName: string | null) => void;
  onAddPartner: (id: number, partnerName: string) => void;
  onFinish: (id: number) => void;
  busy: boolean;
  startDisabled?: boolean;
}) {
  const [showStartForm, setShowStartForm] = useState(false);
  const [showPartnerForm, setShowPartnerForm] = useState(false);
  const [workerCount, setWorkerCount] = useState<1 | 2>(order.workerCount === 2 ? 2 : 1);
  const [partnerName, setPartnerName] = useState(order.workerPartnerName ?? '');
  const isWaiting = order.status === 'INGRESADO';
  const isActive = order.status === 'EN_SERVICIO';
  const isFinished = ['LISTO', 'ENTREGADO'].includes(order.status);
  const eta = formatTime(order.estimatedFinishAt);
  return (
    <article data-testid={`card-worker-order-${order.id}`} className={`overflow-hidden rounded-[1.5rem] border bg-[#fffdf7] transition-shadow ${isActive ? 'border-[#b8ce99] shadow-[0_10px_32px_rgba(49,94,80,.09)]' : 'border-[#dbe3d8] shadow-[0_4px_18px_rgba(32,60,52,.035)]'}`}>
      <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <StatusPill status={order.status} />
            <span className="font-mono-ui text-[10px] font-bold uppercase tracking-[.12em] text-[#9aa49a]">Orden {order.number}</span>
          </div>
          <div className="mt-4 flex items-start gap-3.5">
            <div className={`grid size-12 shrink-0 place-items-center rounded-2xl ${isActive ? 'bg-[#e8efd9] text-[#55733f]' : 'bg-[#edf0e7] text-[#587064]'}`}><CarFront size={24} /></div>
            <div className="min-w-0">
              <h3 data-testid={`text-service-${order.id}`} className="truncate text-xl font-bold leading-tight tracking-[-.035em] text-[#25483d] sm:text-[22px]">{order.serviceName}</h3>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[#77877d]">
                <span className="inline-flex items-center gap-1.5"><UserRound size={14} />{order.customer}</span>
                <span data-testid={`text-plate-${order.id}`} className="inline-flex items-center gap-1.5 font-mono-ui text-[12px] font-bold tracking-[.08em] text-[#526b5d]"><CarFront size={14} />{order.plate}</span>
              </div>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[#e9ede6] pt-4">
            {order.assignedWorkerName && <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#526b5d]"><UserRound size={15} />Responsable: {order.assignedWorkerName}</span>}
            {isActive ? (
              <>
                <span className="inline-flex items-center gap-2 text-sm text-[#5f7668]"><Users size={16} />{order.workerCount ?? 1} {order.workerCount === 1 ? 'operador' : 'operadores'}{order.workerPartnerName ? ` · ${order.workerPartnerName}` : ''}</span>
                <span className="inline-flex items-center gap-2 font-mono-ui text-[12px] font-bold tabular text-[#315e50]" data-testid={`text-live-timer-${order.id}`}><Timer size={16} />{formatClock(elapsedFrom(order.serviceStartedAt, now))}</span>
                <span className="inline-flex items-center gap-2 text-sm text-[#71816f]" data-testid={`text-server-eta-${order.id}`}><Clock3 size={15} />Entrega estimada {eta}</span>
              </>
            ) : isFinished ? (
              <>
                <span className="inline-flex items-center gap-2 text-sm text-[#67786e]"><CheckCircle2 size={16} />Servicio completado</span>
                {order.actualDurationMinutes != null && <span className="font-mono-ui text-[11px] text-[#7c8a80]">{order.actualDurationMinutes} min</span>}
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-2 text-sm text-[#71816f]"><Clock3 size={15} />{order.estimatedMinutes ? `${order.estimatedMinutes} min estimados` : 'Duración por definir'}</span>
                <span className="inline-flex items-center gap-2 text-sm text-[#71816f]"><Users size={15} />Asigna el equipo al comenzar</span>
              </>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-2 lg:w-[210px]">
          {isWaiting && !showStartForm && <button type="button" onClick={() => setShowStartForm(true)} disabled={busy || startDisabled} data-testid={`button-start-${order.id}`} className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[#315e50] px-5 font-bold text-white transition hover:bg-[#24483d] disabled:opacity-55"><Play size={17} fill="currentColor" />Iniciar servicio</button>}
          {isActive && <><button type="button" onClick={() => setShowPartnerForm((shown) => !shown)} disabled={busy || order.workerCount === 2} data-testid={`button-add-partner-${order.id}`} className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[#cfdbd3] bg-white px-4 text-sm font-bold text-[#315e50] transition hover:bg-[#edf2e8] disabled:cursor-not-allowed disabled:opacity-55"><Users size={17} />{order.workerCount === 2 ? 'Equipo completo' : 'Agregar ayudante'}</button><button type="button" onClick={() => onFinish(order.id)} disabled={busy} data-testid={`button-finish-${order.id}`} className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[#d8e9b2] px-5 font-bold text-[#2c4c3c] transition hover:bg-[#cbe19a] disabled:opacity-55">{busy ? <LoaderCircle size={18} className="animate-spin" /> : <Check size={18} />}Finalizar servicio</button></>}
          {isFinished && <div className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[#dbe3d8] px-4 text-sm font-semibold text-[#718178]"><CheckCircle2 size={17} />Listo</div>}
          {isWaiting && showStartForm && (
            <form onSubmit={(event) => { event.preventDefault(); onStart(order.id, workerCount, workerCount === 2 ? partnerName.trim() || null : null); }} className="rounded-xl border border-[#dbe3d8] bg-[#f8f8f0] p-3">
              <div className="mb-2 flex items-center justify-between"><p className="text-xs font-bold text-[#315e50]">Equipo de servicio</p><button type="button" aria-label="Cancelar inicio" onClick={() => setShowStartForm(false)} className="grid size-8 place-items-center rounded-lg text-[#77877d] hover:bg-[#e8ede4]" data-testid={`button-cancel-start-${order.id}`}><X size={16} /></button></div>
              <div className="grid grid-cols-2 gap-2">
                {[1, 2].map((count) => <button type="button" key={count} onClick={() => setWorkerCount(count as 1 | 2)} aria-pressed={workerCount === count} data-testid={`button-worker-count-${count}-${order.id}`} className={`min-h-10 rounded-lg border text-xs font-bold ${workerCount === count ? 'border-[#789c4e] bg-[#e5efd3] text-[#365740]' : 'border-[#d5ded3] bg-white text-[#687c73]'}`}>{count} {count === 1 ? 'operador' : 'operadores'}</button>)}
              </div>
              {workerCount === 2 && <input value={partnerName} onChange={(event) => setPartnerName(event.target.value)} maxLength={120} placeholder="Nombre del compañero" aria-label="Nombre del compañero" data-testid={`input-partner-name-${order.id}`} className="mt-2 min-h-10 w-full rounded-lg border border-[#d5ded3] bg-white px-3 text-sm text-[#203c34] placeholder:text-[#9ba79d]" />}
              <button type="submit" disabled={busy || startDisabled || (workerCount === 2 && !partnerName.trim())} data-testid={`button-confirm-start-${order.id}`} className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#315e50] text-sm font-bold text-white disabled:opacity-50"><Play size={15} fill="currentColor" />Confirmar inicio</button>
            </form>
          )}
          {isActive && showPartnerForm && order.workerCount !== 2 && (
            <form onSubmit={(event) => { event.preventDefault(); onAddPartner(order.id, partnerName.trim()); }} className="rounded-xl border border-[#dbe3d8] bg-[#f8f8f0] p-3">
              <div className="mb-2 flex items-center justify-between"><p className="text-xs font-bold text-[#315e50]">Sumar colaborador</p><button type="button" aria-label="Cerrar" onClick={() => setShowPartnerForm(false)} className="grid size-8 place-items-center rounded-lg text-[#77877d] hover:bg-[#e8ede4]" data-testid={`button-cancel-add-partner-${order.id}`}><X size={16} /></button></div>
              <input value={partnerName} onChange={(event) => setPartnerName(event.target.value)} maxLength={120} placeholder="Nombre del compañero" aria-label="Nombre del compañero" data-testid={`input-add-partner-${order.id}`} className="min-h-10 w-full rounded-lg border border-[#d5ded3] bg-white px-3 text-sm text-[#203c34] placeholder:text-[#9ba79d]" />
              <p className="mt-2 text-xs leading-5 text-[#758579]">La hora estimada se actualizará según el tiempo que falta.</p>
              <button type="submit" disabled={busy || !partnerName.trim()} data-testid={`button-confirm-add-partner-${order.id}`} className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#315e50] text-sm font-bold text-white disabled:opacity-50"><Users size={15} />Agregar y recalcular</button>
            </form>
          )}
        </div>
      </div>
    </article>
  );
}

function ErrorScreen({ title, detail, onRetry }: { title: string; detail: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-[1.5rem] border border-[#e8c9bf] bg-[#fffaf5] p-8 text-center">
      <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#f8e8e1] text-[#a34c3d]"><CircleAlert size={23} /></div>
      <h2 className="mt-4 text-xl font-bold text-[#334f43]">{title}</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#77877d]">{detail}</p>
      <button type="button" onClick={onRetry} data-testid="button-retry" className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#315e50] px-5 font-bold text-white hover:bg-[#24483d]"><RefreshCw size={16} />Reintentar</button>
    </div>
  );
}

function LoadingScreen({ label = 'Cargando' }: { label?: string }) {
  return (
    <main className="min-h-[100dvh] bg-[#f4f2e8] px-4 py-8">
      <div className="mx-auto max-w-[1050px]">
        <div className="h-[68px] animate-pulse rounded-2xl bg-[#e5e9dd]" />
        <div className="mt-10 flex items-center gap-3 text-sm font-semibold text-[#708178]" role="status" aria-live="polite"><LoaderCircle size={18} className="animate-spin" />{label}</div>
        <div className="mt-7 space-y-4">{[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-[1.5rem] border border-[#e0e5db] bg-[#fbfaf4]" />)}</div>
      </div>
    </main>
  );
}

function EmptyQueue() {
  return (
    <div className="rounded-[1.75rem] border border-dashed border-[#cbd8c9] bg-[#fbfaf4] px-6 py-14 text-center">
      <div className="mx-auto grid size-16 place-items-center rounded-[1.25rem] bg-[#e8efd9] text-[#638149]"><CarFront size={30} /></div>
      <p className="mt-5 font-mono-ui text-[10px] font-bold uppercase tracking-[.17em] text-[#8b988d]">Cola despejada</p>
      <h2 className="mt-2 text-2xl font-bold tracking-[-.04em] text-[#315e50]">Sin servicios por ahora.</h2>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#74847a]">Cuando ingrese un vehículo, aparecerá aquí automáticamente. Puedes dejar este tablet abierto.</p>
      <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#eaf0df] px-3 py-2 text-xs font-semibold text-[#587449]"><Radio size={14} />Escucha activa de la cola</div>
    </div>
  );
}

function WorkerQueue() {
  const branch = useGetBranchSettings({ query: { queryKey: getGetBranchSettingsQueryKey(), refetchInterval: 15_000, retry: false } });
  const auth = useAuth();
  const { signOut } = useClerk();
  const [now, setNow] = useState(Date.now());
  const [mutationError, setMutationError] = useState('');
  const [location, setLocation] = useLocation();
  const deviceToken = auth.userId ? localStorage.getItem(deviceStorageKey(auth.userId)) : null;
  const orderQueryKey = useMemo(() => ['worker-orders', auth.userId ?? 'signed-out', deviceToken ? 'paired' : 'unpaired'], [auth.userId, deviceToken]);
  const request = useMemo(() => ({ headers: { 'X-EcoClean-Worker-Device': deviceToken ?? '' } }), [deviceToken]);
  const ordersQuery = useGetWorkerOrders({
    query: { enabled: !!deviceToken, queryKey: orderQueryKey, refetchInterval: 5_000, refetchOnWindowFocus: true },
    request,
  });
  const workerShift = useGetWorkerShift({ request, query: { enabled: !!deviceToken, queryKey: getGetWorkerShiftQueryKey(), refetchInterval: 5_000, retry: false } });
  const client = useQueryClient();
  const startService = useStartWorkerService({ request });
  const finishService = useFinishWorkerService({ request });
  const addPartner = useAddWorkerPartner({ request });
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  const orders = ordersQuery.data ?? [];
  const waiting = orders.filter((order) => order.status === 'INGRESADO');
  const active = orders.filter((order) => order.status === 'EN_SERVICIO');
  const finished = orders.filter((order) => ['LISTO', 'ENTREGADO'].includes(order.status));
  const refresh = () => ordersQuery.refetch();
  const refreshWorkforce = () => {
    void ordersQuery.refetch();
    void workerShift.refetch();
  };
  const begin = (id: number, workerCount: 1 | 2, partnerName: string | null) => {
    setMutationError('');
    startService.mutate(
      { id, data: { workerCount, partnerName } },
      {
        onSuccess: () => client.invalidateQueries({ queryKey: orderQueryKey }),
        onError: () => setMutationError('No se pudo iniciar el servicio. La cola se actualizará para comprobar su estado.'),
      },
    );
  };
  const finish = (id: number) => {
    setMutationError('');
    finishService.mutate(
      { id },
      {
        onSuccess: () => client.invalidateQueries({ queryKey: orderQueryKey }),
        onError: () => setMutationError('No se pudo finalizar el servicio. Intenta de nuevo en un momento.'),
      },
    );
  };
  const addHelper = (id: number, partnerName: string) => {
    setMutationError('');
    addPartner.mutate(
      { id, data: { partnerName } },
      {
        onSuccess: () => client.invalidateQueries({ queryKey: orderQueryKey }),
        onError: () => setMutationError('No se pudo agregar al ayudante. La cola se actualizará para comprobar el estado.'),
      },
    );
  };
  const mutationBusy = startService.isPending || finishService.isPending || addPartner.isPending;
  const signOutAndClear = async () => {
    client.clear();
    await signOut({ redirectUrl: basePath || '/' });
  };
  if (!deviceToken) return <Redirect to="/pair" />;
  if (location === '/worker' && auth.isLoaded && !auth.isSignedIn) return <Redirect to="/" />;
  return (
    <main className="min-h-[100dvh] bg-[#f4f2e8] text-[#203c34]">
      <header className="sticky top-0 z-20 border-b border-[#dce5da] bg-[#f8f7ef]/95 backdrop-blur-md">
        <div className="mx-auto flex min-h-[76px] max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-7 lg:px-10">
          <div className="min-w-0"><Link href="/" className="flex items-center gap-3 text-[#25483d] no-underline" data-testid="link-worker-brand"><BrandMark /></Link>
            <p data-testid="text-worker-branch" className="max-w-64 truncate pb-1 text-xs font-semibold text-[#607a65]">{branch.data?.name ?? 'Sucursal'}{branch.isError ? ' · Sin conexión' : ''}</p>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden items-center gap-2 rounded-full border border-[#d6e0cf] bg-[#edf2e6] px-3 py-2 text-xs font-bold text-[#597646] sm:flex"><span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[#82a44e] opacity-50" /><span className="relative inline-flex size-2 rounded-full bg-[#789b49]" /></span>En línea</div>
            <button type="button" onClick={() => setLocation('/pair')} data-testid="button-repair-device" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#cfdbd3] bg-[#fffdf7] px-3 text-sm font-semibold text-[#526c5e] hover:bg-[#edf2e8] sm:px-4"><MonitorSmartphone size={16} /><span className="hidden sm:inline">Dispositivo</span></button>
            <button type="button" onClick={signOutAndClear} data-testid="button-worker-signout" className="grid size-11 place-items-center rounded-xl border border-[#cfdbd3] bg-[#fffdf7] text-[#526c5e] hover:bg-[#edf2e8]" aria-label="Cerrar sesión"><LogOut size={17} /></button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-[1440px] px-4 pb-10 pt-7 sm:px-7 sm:pt-10 lg:px-10">
        <section className="mb-8 flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div>
            <div className="mb-3 flex items-center gap-2 font-mono-ui text-[10px] font-bold uppercase tracking-[.17em] text-[#80917f]"><span>Centro de trabajo</span><ChevronRight size={13} /><span className="text-[#4e6b54]">Cola en vivo</span></div>
            <h1 className="text-4xl font-bold leading-none tracking-[-.065em] text-[#203c34] sm:text-5xl">Buenos días, equipo.</h1>
            <p className="mt-3 text-sm text-[#718177] sm:text-base">El trabajo de hoy, en un solo lugar.</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="rounded-2xl border border-[#dce4d9] bg-[#fffdf7] px-4 py-3">
              <p className="font-mono-ui text-[9px] font-bold uppercase tracking-[.14em] text-[#869286]">En servicio</p>
              <p className="mt-0.5 text-2xl font-bold tabular tracking-[-.04em] text-[#315e50]" data-testid="value-active-count">{String(active.length).padStart(2, '0')}</p>
            </div>
            <div className="rounded-2xl border border-[#dce4d9] bg-[#fffdf7] px-4 py-3">
              <p className="font-mono-ui text-[9px] font-bold uppercase tracking-[.14em] text-[#869286]">Por iniciar</p>
              <p className="mt-0.5 text-2xl font-bold tabular tracking-[-.04em] text-[#315e50]" data-testid="value-waiting-count">{String(waiting.length).padStart(2, '0')}</p>
            </div>
            <button type="button" onClick={refresh} disabled={ordersQuery.isFetching} aria-label="Actualizar cola" data-testid="button-refresh-orders" className="grid size-[54px] place-items-center rounded-2xl border border-[#dce4d9] bg-[#fffdf7] text-[#607a65] transition hover:bg-[#eaf0e1] disabled:opacity-55"><RefreshCw size={19} className={ordersQuery.isFetching ? 'animate-spin' : ''} /></button>
          </div>
        </section>
        <div className="mb-5">
          <WorkerShiftPanel request={request} onChange={refreshWorkforce} />
        </div>
        <div className="mb-7 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-[#dce5d7] bg-[#e9efe1] px-4 py-3 text-xs text-[#5c735f] sm:px-5">
          <span className="inline-flex items-center gap-2 font-semibold"><Radio size={15} className="text-[#71904c]" />Actualización automática cada 5 s</span>
          <span className="hidden h-4 w-px bg-[#cad7c4] sm:block" />
          <span className="inline-flex items-center gap-2"><Timer size={15} />El cronómetro comienza con la hora del servidor</span>
          <span className="ml-auto hidden font-mono-ui text-[10px] tracking-[.1em] text-[#84927f] md:inline">TABLET · OPERADOR</span>
        </div>
        {mutationError && <div role="alert" data-testid="status-order-mutation-error" className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#edcbc1] bg-[#fbefeb] px-4 py-3 text-sm text-[#8e3931]"><span className="flex items-center gap-2"><CircleAlert size={17} />{mutationError}</span><button type="button" onClick={() => setMutationError('')} aria-label="Cerrar aviso" className="grid size-8 place-items-center rounded-lg hover:bg-[#f4dcd4]"><X size={16} /></button></div>}
        {ordersQuery.isLoading ? (
          <div className="space-y-4" aria-label="Cargando órdenes">{[0, 1, 2].map((item) => <div key={item} className="h-44 animate-pulse rounded-[1.5rem] border border-[#e0e5db] bg-[#fbfaf4]" />)}</div>
        ) : ordersQuery.isError ? (
          <ErrorScreen title="No se pudo cargar la cola" detail="La conexión con los servicios está interrumpida. Tus acciones no se han perdido; vuelve a intentarlo." onRetry={refresh} />
        ) : orders.length === 0 ? (
          <EmptyQueue />
        ) : (
          <div className="space-y-9">
            {active.length > 0 && <section aria-labelledby="active-heading"><div className="mb-4 flex items-center gap-3"><div className="grid size-9 place-items-center rounded-xl bg-[#dce9c8] text-[#537044]"><Activity size={18} /></div><div><h2 id="active-heading" className="text-lg font-bold tracking-[-.025em]">En curso</h2><p className="text-xs text-[#849186]">El cronómetro corre en tiempo real</p></div><span className="ml-auto rounded-full bg-[#e8efd9] px-2.5 py-1 font-mono-ui text-[10px] font-bold text-[#597546]">{active.length}</span></div><div className="space-y-3">{active.map((order) => <OrderCard key={order.id} order={order} now={now} onStart={begin} onAddPartner={addHelper} onFinish={finish} busy={mutationBusy} />)}</div></section>}
            {waiting.length > 0 && <section aria-labelledby="waiting-heading"><div className="mb-4 flex items-center gap-3"><div className="grid size-9 place-items-center rounded-xl bg-[#f0e8d9] text-[#987142]"><Clock3 size={18} /></div><div><h2 id="waiting-heading" className="text-lg font-bold tracking-[-.025em]">Esperando inicio</h2><p className="text-xs text-[#849186]">Ordenados según llegada al centro</p></div><span className="ml-auto rounded-full bg-[#f2eadb] px-2.5 py-1 font-mono-ui text-[10px] font-bold text-[#92703f]">{waiting.length}</span></div><div className="space-y-3">{waiting.map((order) => <OrderCard key={order.id} order={order} now={now} onStart={begin} onAddPartner={addHelper} onFinish={finish} busy={mutationBusy} startDisabled={Boolean(!workerShift.data?.currentShift || (order.assignedWorkerId && order.assignedWorkerId !== auth.userId))} />)}</div></section>}
            {finished.length > 0 && <section aria-labelledby="finished-heading"><div className="mb-4 flex items-center gap-3"><div className="grid size-9 place-items-center rounded-xl bg-[#e6ebe6] text-[#718278]"><CheckCircle2 size={18} /></div><div><h2 id="finished-heading" className="text-lg font-bold tracking-[-.025em]">Completados</h2><p className="text-xs text-[#849186]">Servicios finalizados de la cola</p></div><span className="ml-auto rounded-full bg-[#e8ede9] px-2.5 py-1 font-mono-ui text-[10px] font-bold text-[#738278]">{finished.length}</span></div><div className="space-y-3">{finished.map((order) => <OrderCard key={order.id} order={order} now={now} onStart={begin} onAddPartner={addHelper} onFinish={finish} busy={mutationBusy} />)}</div></section>}
          </div>
        )}
        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-[#dce4d9] pt-5 text-xs text-[#879389]">
          <span className="inline-flex items-center gap-2"><ShieldCheck size={14} />Dispositivo enlazado de forma segura</span><span className="font-mono-ui tracking-[.07em]">ECOCLEAN CAR · OPERACIONES</span>
        </footer>
      </div>
    </main>
  );
}

function ProtectedWorker() {
  return <AccessGate requireDevice><WorkerQueue /></AccessGate>;
}

function AuthPage({ kind }: { kind: 'sign-in' | 'sign-up' }) {
  const auth = useAuth();
  const { user } = useUser();
  const { signOut } = useClerk();
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const invited = new URLSearchParams(window.location.search).has('__clerk_ticket');
  const currentUser = useGetCurrentUser({
    query: {
      enabled: auth.isLoaded && !!auth.isSignedIn,
      queryKey: [...getGetCurrentUserQueryKey(), auth.userId ?? 'signed-out'],
      retry: false,
    },
  });
  if (!auth.isLoaded) return <LoadingScreen label="Verificando sesión" />;
  if (invited && kind === 'sign-in') return <Redirect to={`/sign-up${window.location.search}`} />;
  if (auth.isSignedIn && currentUser.isLoading) return <LoadingScreen label="Verificando permisos" />;
  if (auth.isSignedIn && currentUser.isError) return <ErrorScreen title="No pudimos verificar tu acceso" detail="Reintenta para comprobar tu cuenta." onRetry={() => currentUser.refetch()} />;
  if (auth.isSignedIn && !invited && currentUser.data?.role === 'OPERADOR') return <Redirect to="/worker" />;

  return (
    <main className="eco-grid flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-[#f4f2e8] px-4 py-10">
      <Link href="/" className="text-[#25483d] no-underline" data-testid="link-auth-brand"><BrandMark /></Link>
      <div className="w-full max-w-[460px] rounded-[2rem] border border-[#dce4d9] bg-[#fffdf7] p-3 shadow-[0_24px_64px_rgba(32,60,52,.08)]">
        {auth.isSignedIn ? (
          <section className="p-6 text-center sm:p-8">
            <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#e6edda] text-[#315e50]"><UserRound size={25} /></div>
            <h1 className="mt-5 text-2xl font-bold tracking-[-.04em] text-[#203c34]">Hay otra cuenta abierta</h1>
            <p className="mt-3 text-sm leading-6 text-[#687c73]">
              {user?.primaryEmailAddress?.emailAddress
                ? `Sesión actual: ${user.primaryEmailAddress.emailAddress}.`
                : 'Ya existe una sesión en este navegador.'}
              {' '}Para entrar como trabajador, cierra esta sesión e inicia con el correo invitado.
            </p>
            <button
              type="button"
              disabled={switchingAccount}
              onClick={async () => {
                setSwitchingAccount(true);
                setSwitchError('');
                try {
                  await signOut({ redirectUrl: invited ? `${basePath}/sign-up${window.location.search}` : `${basePath}/sign-in` });
                } catch {
                  setSwitchError('No se pudo cerrar la sesión. Inténtalo nuevamente.');
                  setSwitchingAccount(false);
                }
              }}
              className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#315e50] px-5 font-bold text-white disabled:opacity-60"
              data-testid="button-switch-worker-account"
            >
              {switchingAccount ? <LoaderCircle size={17} className="animate-spin" /> : <LogOut size={17} />}
              {switchingAccount ? 'Cerrando sesión…' : 'Cambiar a la cuenta del trabajador'}
            </button>
            {switchError && <p role="alert" className="mt-3 text-sm text-[#8e3931]">{switchError}</p>}
          </section>
        ) : kind === 'sign-in' ? (
          <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
        ) : (
          <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
        )}
      </div>
      <p className="text-xs text-[#7b8a80]">Acceso privado para el equipo EcoClean Car</p>
    </main>
  );
}

function Router() {
  const [location] = useLocation();
  return (
    <ErrorBoundary resetKey={location}>
      <Switch>
        <Route path="/" component={WorkerHomeRoute} />
        <Route path="/sign-in/*?" component={() => <AuthPage kind="sign-in" />} />
        <Route path="/sign-up/*?" component={() => <AuthPage kind="sign-up" />} />
        <Route path="/pair" component={PairPage} />
        <Route path="/worker" component={ProtectedWorker} />
        <Route component={NotFound} />
      </Switch>
    </ErrorBoundary>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base={basePath}>
        <ClerkRoutes />
      </WouterRouter>
    </QueryClientProvider>
  );
}

function ClerkRoutes() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      signInForceRedirectUrl={`${basePath}/worker`}
      signUpForceRedirectUrl={`${basePath}/worker`}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
      localization={{
        signIn: { start: { title: 'Bienvenido de vuelta', subtitle: 'Accede a tu turno EcoClean' } },
        signUp: { start: { title: 'Crea tu acceso', subtitle: 'Únete al equipo EcoClean Car' } },
      }}
    >
      <AuthCacheBoundary>
        <TooltipProvider>
          <Router />
          <Toaster />
        </TooltipProvider>
      </AuthCacheBoundary>
    </ClerkProvider>
  );
}

export default App;

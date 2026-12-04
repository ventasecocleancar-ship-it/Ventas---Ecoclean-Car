import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react';
import { useUser } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { getGetCurrentUserQueryKey, getGetUsersQueryKey } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

const AccountNameContext = createContext<string | null>(null);

export function AccountNameProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  return <AccountNameContext.Provider value={user?.fullName?.trim() || user?.primaryEmailAddress?.emailAddress || null}>
    {children}
  </AccountNameContext.Provider>;
}

export function useAccountName(fallback = 'Mi cuenta') {
  return useContext(AccountNameContext) || fallback;
}

export function EditProfileButton() {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!user || pending) return;
    if (!firstName.trim()) {
      setError('Escribe al menos tu nombre.');
      return;
    }
    setPending(true);
    setError('');
    try {
      // Clerk owns the profile; update only this signed-in user's names, never their role.
      await user.update({ firstName: firstName.trim(), lastName: lastName.trim() });
      await user.reload();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetCurrentUserQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetUsersQueryKey() }),
      ]);
      setSaved(true);
      setOpen(false);
    } catch {
      setError('No se pudo guardar el nombre. Revisa tu conexión e inténtalo nuevamente.');
    } finally {
      setPending(false);
    }
  }

  return <>
    <button type="button" data-testid="button-edit-profile" disabled={!user}
      className="mb-2 w-full rounded-xl border border-[#cbd9cf] px-3 py-2.5 text-left text-xs font-bold text-[#285c4d] hover:bg-[#e4efe9] disabled:opacity-50"
      onClick={() => {
        setFirstName(user?.firstName || '');
        setLastName(user?.lastName || '');
        setError('');
        setSaved(false);
        setOpen(true);
      }}>Editar mi nombre</button>
    {saved && <p role="status" className="px-2 pb-3 text-xs text-[#285c4d]">Nombre guardado correctamente.</p>}
    <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}>
      <DialogContent className="bg-[#faf8f0] text-[#173a32] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar mi nombre</DialogTitle>
          <DialogDescription>Se actualizará en tu cuenta y en el saludo del sistema. Tu correo y permisos no cambiarán.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div><Label htmlFor="profile-first-name">Nombre</Label>
            <Input id="profile-first-name" data-testid="input-profile-first-name" autoComplete="given-name" required maxLength={100} value={firstName} disabled={pending} onChange={event => setFirstName(event.target.value)} className="mt-2" />
          </div>
          <div><Label htmlFor="profile-last-name">Apellido</Label>
            <Input id="profile-last-name" data-testid="input-profile-last-name" autoComplete="family-name" maxLength={100} value={lastName} disabled={pending} onChange={event => setLastName(event.target.value)} className="mt-2" />
          </div>
          {error && <p role="alert" className="text-sm text-[#a64a30]">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="submit" data-testid="button-save-profile" disabled={pending || !user || !firstName.trim()} className="bg-[#1e6b58] text-white">{pending ? 'Guardando…' : 'Guardar nombre'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}

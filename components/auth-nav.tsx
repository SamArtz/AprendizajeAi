'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, CircleUserRound, LogOut } from 'lucide-react';
import { useAuth } from './auth-provider';

export default function AuthNav({ profileOnly = false }: { profileOnly?: boolean }) {
  const { user } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function logout() {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch('/api/logout', { method: 'POST' });
      if (!response.ok) throw Error();
      router.replace('/login');
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const logoutButton = <button disabled={busy} onClick={logout} className="inline-flex items-center gap-2 text-xs text-slate-600 disabled:opacity-50">
    <LogOut size={15} aria-hidden="true" />{busy ? 'Cerrando…' : 'Cerrar sesión'}
  </button>;
  const logoutError = error && <p role="alert" className="text-xs text-red-700">No se pudo cerrar sesión. Reintenta.</p>;

  if (profileOnly) {
    return user && <details className="relative z-10 shrink-0">
      <summary className="flex list-none items-center rounded-full p-2 text-slate-700 hover:bg-stone-100 [&::-webkit-details-marker]:hidden">
        <CircleUserRound size={21} aria-hidden="true" /><span className="sr-only">Perfil</span>
      </summary>
      <div className="absolute right-0 top-full grid w-52 gap-3 rounded-lg border border-stone-200 bg-white p-4 shadow-sm">
        <p className="break-words text-sm font-medium">{user.nombre}</p>
        {logoutButton}{logoutError}
      </div>
    </details>;
  }

  return <div className="order-2 flex flex-wrap items-center gap-3 lg:order-3">
    {user && <Link href="/chat-juridico" className="text-sm font-medium text-blue-700 hover:underline">Chat jurídico</Link>}
    <Link href={user ? '/dashboard' : '/login'} className="inline-flex items-center gap-2 rounded-lg bg-blue-950 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-900">
      {user ? 'Mi aprendizaje' : 'Iniciar sesión'}<ArrowUpRight size={16} aria-hidden="true" />
    </Link>
    {user && logoutButton}{logoutError}
  </div>;
}

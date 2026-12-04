'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, ChevronUp, CircleUserRound, LogOut } from 'lucide-react';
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

  const logoutButton = <button disabled={busy} onClick={logout} className="inline-flex items-center gap-2 text-xs text-inherit disabled:opacity-50">
    <LogOut size={15} aria-hidden="true" />{busy ? 'Cerrando…' : 'Cerrar sesión'}
  </button>;
  const logoutError = error && <p role="alert" className="text-xs text-red-700">No se pudo cerrar sesión. Reintenta.</p>;

  if (profileOnly) {
    return user && <details className="relative z-10 w-full min-w-0 md:mt-auto md:border-t md:border-white/15 md:pt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 text-sm text-[#f9f8f6] hover:bg-white/10 [&::-webkit-details-marker]:hidden">
        <CircleUserRound size={21} aria-hidden="true" className="shrink-0" />
        <span className="sr-only">Perfil de </span><span className="min-w-0 flex-1 truncate" title={user.nombre}>{user.nombre}</span>
        <ChevronUp size={16} aria-hidden="true" className="shrink-0 rotate-180 md:rotate-0" />
      </summary>
      <div className="absolute inset-x-0 top-full mt-1 grid gap-3 rounded-lg border border-[#344459] bg-[#192a40] p-4 text-[#f9f8f6] shadow-lg md:top-auto md:bottom-full md:mt-0 md:mb-2">
        {logoutButton}{logoutError}
      </div>
    </details>;
  }

  return <div className="order-2 flex flex-wrap items-center gap-3 lg:order-3">
    <Link href="/chat-juridico" className="text-sm font-medium text-blue-700 hover:underline">Chat jurídico</Link>
    <Link href={user ? '/dashboard' : '/login'} className="inline-flex items-center gap-2 rounded-lg bg-blue-950 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-900">
      {user ? 'Mi aprendizaje' : 'Iniciar sesión'}<ArrowUpRight size={16} aria-hidden="true" />
    </Link>
    {user && logoutButton}{logoutError}
  </div>;
}

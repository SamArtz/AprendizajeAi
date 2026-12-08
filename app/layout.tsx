import type { Metadata } from 'next';
import Link from 'next/link';
import { Layers } from 'lucide-react';
import './globals.css';
import { getCurrentUser } from '../lib/auth';
import { AuthProvider } from '../components/auth-provider';
import AuthNav from '../components/auth-nav';
import PublicChrome from '../components/public-chrome';

export const metadata: Metadata = {
  title: 'Adaptia | Asistente jurídico',
  description: 'Investigación jurídica de El Salvador con consultas y fuentes legislativas.',
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();

  return (
    <html lang="es" data-scroll-behavior="smooth">
      <body>
        <AuthProvider user={user}>
          <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-blue-950 focus:p-3 focus:text-white">
            Ir al contenido
          </a>
          <PublicChrome>
            <header className="sticky top-0 z-30 border-b border-blue-100 bg-white/95 backdrop-blur">
              <nav aria-label="Navegación principal" className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
                <Link href="/chat-juridico" className="flex items-center gap-2 text-xl font-bold tracking-tight">
                  <span className="rounded-lg bg-blue-950 p-2 text-white"><Layers size={20} aria-hidden="true" /></span>
                  adaptia<span className="text-blue-600">.</span>
                </Link>
                <AuthNav />
              </nav>
            </header>
          </PublicChrome>
          <div id="main-content" tabIndex={-1} className="outline-none">{children}</div>
        </AuthProvider>
      </body>
    </html>
  );
}

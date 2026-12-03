'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUp, ArrowUpRight, BookOpen, FileText, Layers, LoaderCircle, Plus, X } from 'lucide-react';
import type { LegalReply } from '../lib/legal-chat';
import AuthNav from './auth-nav';

type Exchange = { question: string; reply: LegalReply };
type Panel = { kind: 'library' } | { kind: 'sources'; reply: LegalReply };
const examples = ['¿Cómo se calcula el aguinaldo?', 'Vacaciones anuales', 'Artículo 198'];
const sidebarAction = 'inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-[#26364d] hover:bg-stone-200/60 disabled:opacity-45';

export default function LegalChat({ allowed }: { allowed: boolean }) {
  const [question, setQuestion] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<Panel>({ kind: 'library' });
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!(exchanges.length || busy) || !transcript.current) return;
    transcript.current.scrollTo({
      top: transcript.current.scrollHeight,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [exchanges.length, busy]);

  function openPanel(next: Panel) {
    setPanel(next);
    dialog.current?.showModal();
  }

  function newConsultation() {
    setQuestion('');
    setExchanges([]);
    setError('');
    input.current?.focus();
  }

  async function send(value = question) {
    const text = value.trim();
    if (controller.current || text.length < 3 || text.length > 500) return;
    const request = new AbortController();
    controller.current = request;
    setQuestion(text);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/chat-juridico', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
        signal: request.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo completar la consulta.');
      setExchanges(previous => [...previous, { question: text, reply: data }]);
      setQuestion('');
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo conectar.');
    } finally {
      controller.current = null;
      if (!request.signal.aborted) {
        setBusy(false);
      }
    }
  }

  return <main aria-label="Asistente jurídico" className="flex h-dvh flex-col bg-[#faf9f6] text-[#23282e]">
    <header className="shrink-0 border-b border-stone-200 bg-[#fdfcf9]">
      <nav aria-label="Área privada" className="flex min-h-16 items-center gap-3 px-4 sm:gap-8 sm:px-7">
        <Link href="/" className="inline-flex items-center gap-2 font-semibold tracking-tight text-[#182943]">
          <Layers size={18} aria-hidden="true" className="hidden sm:block" />adaptia.
        </Link>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:gap-x-6 sm:text-sm">
          <Link href="/dashboard" className="text-stone-600 hover:text-[#182943]">Aprendizaje</Link>
          <Link href="/chat-juridico" aria-current="page" className="border-b border-[#182943] py-1 font-semibold text-[#182943]">Asistente jurídico</Link>
        </div>
        <AuthNav profileOnly />
      </nav>
    </header>

    <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[13.5rem_minmax(0,1fr)] md:grid-rows-1">
      <aside aria-label="Herramientas de consulta" className="flex items-center gap-1 border-b border-stone-200 bg-[#f6f5f1] px-3 py-2 md:flex-col md:items-stretch md:gap-2 md:border-r md:border-b-0 md:px-4 md:py-6">
        {allowed && <button type="button" disabled={busy} onClick={newConsultation} className={sidebarAction}>
          <Plus size={17} aria-hidden="true" />Nueva consulta
        </button>}
        <button type="button" onClick={() => openPanel({ kind: 'library' })} className={sidebarAction}>
          <BookOpen size={17} aria-hidden="true" />Biblioteca
        </button>
        <div className="hidden border-t border-stone-200 px-3 pt-4 md:mt-3 md:block">
          <p className="text-xs font-semibold text-[#334158]">Código de Trabajo</p>
          <p className="mt-1 text-xs leading-5 text-stone-600">Biblioteca pendiente de revisión</p>
        </div>
      </aside>

      {allowed ? <section aria-label="Consultas jurídicas" className="flex min-h-0 min-w-0 flex-col">
        <div ref={transcript} className="min-h-0 overflow-y-auto overscroll-contain">
          <div aria-live="polite" aria-relevant="additions text" className={exchanges.length || busy ? 'mx-auto max-w-3xl space-y-7 px-4 py-6 sm:px-8' : undefined}>
            {exchanges.map((exchange, index) => <article key={index} className="space-y-4 border-b border-stone-200 pb-6">
              <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-xl bg-stone-200/60 px-4 py-3 text-sm leading-6">
                <span className="sr-only">Tu pregunta: </span>{exchange.question}
              </p>
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-[#26364d]">{exchange.reply.generated ? 'Explicación con IA' : 'Consulta documental'}</h2>
                <p className="whitespace-pre-wrap break-words text-[15px] leading-7">{exchange.reply.answer}</p>
                <p className="text-xs leading-5 text-stone-600">{exchange.reply.notice}</p>
                {exchange.reply.sources.length > 0 && <button
                  type="button"
                  onClick={() => openPanel({ kind: 'sources', reply: exchange.reply })}
                  className="inline-flex items-center gap-2 rounded-md border border-stone-300 px-3 py-2 text-sm font-medium text-[#26364d] hover:bg-stone-100"
                >
                  <FileText size={15} aria-hidden="true" />Ver fuentes ({exchange.reply.sources.length})
                </button>}
              </div>
            </article>)}
            {busy && <p role="status" className="flex items-center gap-2 text-sm text-[#334158]">
              <LoaderCircle size={17} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />Buscando fuentes…
            </p>}
          </div>
        </div>

        <div className={exchanges.length || busy ? 'mt-auto shrink-0 border-t border-stone-200 bg-[#faf9f6]' : 'my-auto min-h-0 overflow-y-auto'}>
          <div className="mx-auto max-w-3xl px-4 py-4 sm:px-8 sm:py-6">
            {!exchanges.length && !busy && <div className="mb-5">
              <h1 className="font-serif text-3xl tracking-tight text-[#182943] sm:text-[2.75rem]">¿Qué necesitas investigar?</h1>
              <p className="mt-2 text-sm text-stone-600">Código de Trabajo de El Salvador</p>
            </div>}
            <form onSubmit={event => { event.preventDefault(); void send(); }}>
              {error && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
              <label htmlFor="legal-question" className="sr-only">Pregunta sobre el Código de Trabajo</label>
              <div className="flex items-end gap-3 rounded-xl border border-stone-300 bg-white p-2.5 shadow-sm focus-within:border-[#334158]">
                <textarea ref={input} id="legal-question" value={question} onChange={event => setQuestion(event.target.value)}
                  disabled={busy} maxLength={500} rows={2} placeholder="Escribe una pregunta o indica un artículo…"
                  className="min-w-0 flex-1 resize-none rounded-md px-2 py-1 text-base leading-6 placeholder:text-stone-500 focus:outline-none disabled:opacity-60" />
                <button type="submit" disabled={busy || question.trim().length < 3} aria-label="Enviar consulta"
                  className="rounded-lg bg-[#182943] p-2.5 text-white hover:bg-[#263b5a] disabled:opacity-45">
                  <ArrowUp size={19} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-2 flex items-start justify-between gap-3 px-1 text-xs leading-5 text-stone-600">
                <details>
                  <summary>Privacidad de las consultas</summary>
                  <p className="mt-1">Cada consulta es independiente y se conserva en pantalla mientras esta página esté abierta. Si la IA está activada, se envían tu pregunta y las fuentes a OpenAI. Usa casos ficticios, sin datos de clientes.</p>
                </details>
                <span className="shrink-0 tabular-nums">{question.length}/500</span>
              </div>
            </form>
            {!exchanges.length && !busy && <div className="mt-5 flex flex-wrap gap-2" aria-label="Ejemplos de consulta">
              {examples.map(example => <button key={example} type="button" onClick={() => void send(example)}
                className="inline-flex items-center gap-2 rounded-lg border border-stone-200 px-3 py-2 text-left text-xs text-stone-700 hover:border-stone-400 hover:bg-white">
                {example}<ArrowUpRight size={13} aria-hidden="true" />
              </button>)}
            </div>}
          </div>
        </div>
      </section> : <section className="min-h-0 overflow-y-auto px-6 py-12 sm:px-12">
        <h1 className="font-serif text-3xl tracking-tight text-[#182943]">Acceso al asistente jurídico</h1>
        <p className="mt-4 max-w-lg text-sm leading-6 text-stone-700">El piloto todavía no está habilitado para esta cuenta. El administrador debe añadir tu correo a las cuentas autorizadas.</p>
      </section>}
    </div>

    <dialog ref={dialog} aria-labelledby="legal-panel-title" className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-md border-l border-stone-200 bg-[#fdfcf9] text-[#23282e] shadow-xl backdrop:bg-[#182943]/20">
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-stone-200 px-5 py-4 sm:px-6">
          <div>
            <h2 id="legal-panel-title" className="font-serif text-2xl text-[#182943]">{panel.kind === 'library' ? 'Biblioteca' : 'Fuentes de la consulta'}</h2>
            {panel.kind === 'sources' && <p className="mt-1 break-all text-xs text-stone-600">Versión {panel.reply.version}</p>}
          </div>
          <form method="dialog">
            <button aria-label="Cerrar panel" className="rounded-md p-2 hover:bg-stone-100"><X size={19} aria-hidden="true" /></button>
          </form>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          {panel.kind === 'library' ? <>
            <h3 className="font-semibold text-[#182943]">Código de Trabajo de El Salvador</h3>
            <p className="text-sm text-stone-700">Compendio CNJ · edición 2025</p>
            <p className="text-sm leading-6 text-stone-700"><strong>Biblioteca pendiente de revisión.</strong> Esta prueba no acredita la vigencia actual de las normas ni sustituye el análisis profesional.</p>
            {allowed && <p className="text-sm leading-6 text-stone-700">Consulta un tema o artículo para recuperar los fragmentos y sus páginas en el PDF.</p>}
          </> : <>
            <p className="text-xs leading-5 text-stone-600">Biblioteca pendiente de revisión. Verifica la vigencia de las normas antes de aplicarlas.</p>
            {panel.reply.sources.map(source => <details key={source.id} className="rounded-lg border border-stone-200 bg-white">
              <summary className="px-4 py-3 text-sm font-semibold text-[#26364d]">
                Artículo {source.articulo}<span className="ml-2 text-xs font-normal text-stone-600">PDF p. {source.paginas_pdf.join(', ')} · parte {source.parte}/{source.total_partes}</span>
              </summary>
              <p className="whitespace-pre-wrap break-words border-t border-stone-200 px-4 py-3 text-sm leading-7">{source.texto}</p>
            </details>)}
          </>}
        </div>
      </div>
    </dialog>
  </main>;
}

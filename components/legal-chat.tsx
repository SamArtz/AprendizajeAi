'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUp, ArrowUpRight, BookOpen, FileText, History, Layers, LoaderCircle, Plus, Scale, Trash2, X } from 'lucide-react';
import type { LegalReply } from '../lib/legal-chat';
import { LEGAL_QUESTION_LIMIT } from '../lib/legal-limits';
import AuthNav from './auth-nav';
import styles from './legal-chat.module.css';

type LegalDocument = { id: string; titulo: string; edicion: string; archivo_pdf?: string | null };
type Exchange = { question: string; reply: LegalReply };
type Conversation = { id: string; titulo: string };
type Panel = { kind: 'library' | 'history' } | { kind: 'sources'; reply: LegalReply };
const examples = ['¿Cómo se calcula el aguinaldo?', '¿Quiénes son sujetos obligados en materia de lavado de activos?', '¿Cómo se regula la jornada nocturna?'];
const sidebarAction = 'inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';

export default function LegalChat({ allowed, documents }: { allowed: boolean; documents: LegalDocument[] }) {
  const [conversationId, setConversationId] = useState<string>();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [question, setQuestion] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<Panel>({ kind: 'library' });
  const transcript = useRef<HTMLDivElement>(null);
  const latestExchange = useRef<HTMLElement>(null);
  const pending = useRef<HTMLParagraphElement>(null);
  const scrollTarget = useRef<'latest' | 'pending' | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!allowed) return;
    const request = new AbortController();
    async function loadHistory() {
      try {
        const response = await fetch('/api/chat-juridico', { signal: request.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setConversations(current => [...current, ...data.conversations.filter(
          (entry: Conversation) => !current.some(item => item.id === entry.id),
        )]);
      } catch (e) {
        if (!request.signal.aborted) setHistoryError(e instanceof Error ? e.message : 'No se pudo cargar el historial.');
      }
    }
    void loadHistory();
    return () => request.abort();
  }, [allowed]);
  useEffect(() => {
    const container = transcript.current;
    const target = scrollTarget.current === 'latest' ? latestExchange.current
      : scrollTarget.current === 'pending' ? pending.current : null;
    if (!container || !target) return;
    const frame = requestAnimationFrame(() => {
      scrollTarget.current = null;
      const top = container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 20;
      container.scrollTo({
        top,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [exchanges, busy]);

  function openPanel(next: Panel) {
    setPanel(next);
    dialog.current?.showModal();
  }

  function newConsultation() {
    scrollTarget.current = null;
    setConversationId(undefined);
    setQuestion('');
    setExchanges([]);
    setError('');
    input.current?.focus({ preventScroll: true });
  }

  async function openConversation(id: string) {
    setLoadingConversation(true);
    setHistoryError('');
    try {
      const response = await fetch(`/api/chat-juridico?id=${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      scrollTarget.current = 'latest';
      setConversationId(id);
      setExchanges(data.exchanges);
      setQuestion('');
      setError('');
      dialog.current?.close();
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : 'No se pudo abrir la conversación.');
    } finally {
      setLoadingConversation(false);
    }
  }

  async function deleteConversation(entry: Conversation) {
    if (!window.confirm('¿Eliminar esta conversación del historial?')) return;
    setLoadingConversation(true);
    setHistoryError('');
    try {
      const response = await fetch(`/api/chat-juridico?id=${entry.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json()).error);
      setConversations(current => current.filter(item => item.id !== entry.id));
      if (conversationId === entry.id) newConsultation();
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : 'No se pudo eliminar la conversación.');
    } finally {
      setLoadingConversation(false);
    }
  }

  const history = <>
    {historyError && <p role="alert" className="px-2 text-xs leading-5 text-red-800">{historyError}</p>}
    {!historyError && !conversations.length && <p className="px-2 text-sm text-slate-600">Aún no hay conversaciones.</p>}
    <ul className="space-y-1">
      {conversations.map(entry => <li key={entry.id} className="flex items-center gap-1">
        <button type="button" disabled={busy || loadingConversation} onClick={() => void openConversation(entry.id)}
          aria-current={entry.id === conversationId ? 'true' : undefined}
          className="min-w-0 flex-1 truncate rounded-md px-2 py-2 text-left text-sm text-blue-950 transition-colors hover:bg-blue-50 aria-current:bg-blue-100 disabled:opacity-60"
          title={entry.titulo}>{entry.titulo}</button>
        <button type="button" disabled={busy || loadingConversation} onClick={() => void deleteConversation(entry)}
          aria-label={`Eliminar conversación: ${entry.titulo}`}
          className="shrink-0 rounded-md p-2 text-slate-600 transition-colors hover:bg-red-50 hover:text-red-800 disabled:opacity-60">
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </li>)}
    </ul>
  </>;

  async function send(value = question) {
    const text = value.trim();
    if (loadingConversation || controller.current || text.length < 3 || text.length > LEGAL_QUESTION_LIMIT) return;
    const request = new AbortController();
    controller.current = request;
    scrollTarget.current = 'pending';
    setQuestion(text);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/chat-juridico', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, conversationId }),
        signal: request.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo completar la consulta.');
      const scroll = transcript.current;
      if (!scroll || scrollTarget.current === 'pending'
        || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 96) {
        scrollTarget.current = 'latest';
      }
      setConversationId(data.conversation.id);
      setConversations(current => [data.conversation, ...current.filter(entry => entry.id !== data.conversation.id)]);
      setExchanges(data.exchanges);
      setQuestion('');
    } catch (e) {
      scrollTarget.current = null;
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo conectar.');
    } finally {
      controller.current = null;
      if (!request.signal.aborted) {
        setBusy(false);
      }
    }
  }

  return <main aria-label="Asistente jurídico" className="flex h-dvh flex-col bg-blue-50 text-slate-900">
    <header className="shrink-0 border-t-[3px] border-t-blue-600 border-b border-b-blue-100 bg-white">
      <nav aria-label="Área privada" className="flex min-h-16 items-center gap-3 px-4 sm:gap-8 sm:px-7">
        <Link href="/" className="inline-flex items-center gap-2 font-bold tracking-tight text-blue-950 sm:text-lg">
          <span className="hidden rounded-lg bg-blue-950 p-2 text-white sm:inline-flex"><Layers size={17} aria-hidden="true" /></span>adaptia<span className="-ml-1.5 text-blue-600">.</span>
        </Link>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:gap-x-6 sm:text-sm">
          <Link href="/dashboard" className="text-slate-600 hover:text-blue-700">Aprendizaje</Link>
          <Link href="/chat-juridico" aria-current="page" className="rounded-lg bg-blue-50 px-2 py-1.5 font-semibold text-blue-800 sm:px-3">Asistente jurídico</Link>
        </div>
        <AuthNav profileOnly />
      </nav>
    </header>

    <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[16rem_minmax(0,1fr)] md:grid-rows-1">
      <aside aria-label="Herramientas de consulta" className="flex min-h-0 flex-wrap items-center gap-2 border-b border-blue-100 bg-white px-3 py-2 md:flex-nowrap md:flex-col md:items-stretch md:border-r md:border-b-0 md:px-4 md:py-6">
        {allowed && <button type="button" disabled={busy || loadingConversation} onClick={newConsultation} className={sidebarAction + " bg-blue-900 text-white hover:bg-blue-800"}>
          <Plus size={17} aria-hidden="true" />Nueva consulta
        </button>}
        <button type="button" onClick={() => openPanel({ kind: 'library' })} className={sidebarAction + ' text-blue-900 hover:bg-blue-50'}>
          <BookOpen size={17} aria-hidden="true" />Biblioteca
        </button>
        {allowed && <>
          <button type="button" onClick={() => openPanel({ kind: 'history' })} className={sidebarAction + ' text-blue-900 hover:bg-blue-50 md:hidden'}>
            <History size={17} aria-hidden="true" />Historial
          </button>
          <section aria-label="Historial" className="mt-3 hidden min-h-0 flex-1 overflow-y-auto border-t border-blue-100 pt-4 md:block">
            <h2 className="mb-2 px-2 text-sm font-semibold text-blue-950">Historial</h2>
            {history}
          </section>
        </>}
      </aside>

      {allowed ? <section aria-label="Consultas jurídicas" className="flex min-h-0 min-w-0 flex-col">
        <div ref={transcript} className="min-h-0 overflow-y-auto overscroll-contain">
          <div aria-live="polite" aria-relevant="additions text" className={exchanges.length || busy ? 'mx-auto max-w-6xl space-y-7 px-4 py-6 sm:px-8' : undefined}>
            {exchanges.map((exchange, index) => {
              const latest = index === exchanges.length - 1;
              return <article key={`${conversationId}-${index}`} ref={latest ? latestExchange : undefined}
                className={`space-y-3 ${latest ? styles.messageEnter : ''}`}>
                <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-blue-900 px-4 py-3 text-sm leading-6 text-white">
                  <span className="sr-only">Tu pregunta: </span>{exchange.question}
                </p>
                <div className="space-y-3 rounded-2xl rounded-tl-sm border border-blue-100 bg-white p-4 shadow-sm shadow-blue-950/5 sm:p-5">
                  <h2 className="text-sm font-semibold text-blue-900">{exchange.reply.generated ? 'Explicación con IA' : 'Consulta documental'}</h2>
                  <p className="whitespace-pre-wrap break-words text-base leading-7">{exchange.reply.answer}</p>
                  <p className="text-xs leading-5 text-slate-600">{exchange.reply.notice}</p>
                  {exchange.reply.sources.length > 0 && <button
                    type="button"
                    onClick={() => openPanel({ kind: 'sources', reply: exchange.reply })}
                    className="inline-flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-900 hover:bg-blue-100"
                  >
                    <FileText size={15} aria-hidden="true" />Ver fuentes ({exchange.reply.sources.length})
                  </button>}
                  {exchange.reply.retrievedCount !== undefined && exchange.reply.retrievedCount > 0 && (
                    <p className="text-xs text-slate-600">{exchange.reply.retrievedCount} fragmentos recuperados para la consulta.</p>
                  )}
                </div>
              </article>;
            })}
            {busy && <p ref={pending} role="status" className={`flex items-center gap-2 text-sm text-blue-800 ${styles.messageEnter}`}>
              <LoaderCircle size={17} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />Buscando fuentes…
            </p>}
          </div>
        </div>

        <div className={exchanges.length || busy ? 'mt-auto max-h-[55%] shrink-0 overflow-y-auto border-t border-blue-100 bg-white' : 'my-auto min-h-0 overflow-y-auto'}>
          <div className="mx-auto max-w-6xl px-4 py-4 sm:px-8 sm:py-6">
            {!exchanges.length && !busy && <div className={`mb-5 flex items-start gap-3 sm:gap-4 ${styles.messageEnter}`}>
              <span className="inline-flex shrink-0 rounded-xl bg-blue-100 p-2.5 text-blue-800 sm:p-3"><Scale size={22} aria-hidden="true" /></span>
              <div><h1 className="text-2xl font-semibold tracking-tight text-blue-950 sm:text-4xl">¿Qué necesitas investigar?</h1>
              <p className="mt-1.5 text-sm leading-5 text-slate-600">Consulta la legislación salvadoreña disponible en la biblioteca.</p></div>
            </div>}
            <form onSubmit={event => { event.preventDefault(); void send(); }}>
              {error && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
              {question.trim().length > LEGAL_QUESTION_LIMIT && <p role="status" className="mb-2 text-sm text-red-800">
                La consulta supera los {LEGAL_QUESTION_LIMIT} caracteres. Puedes editarla antes de enviarla.
              </p>}
              <label htmlFor="legal-question" className="sr-only">Pregunta jurídica</label>
              <div className="flex items-end gap-3 rounded-2xl border border-blue-200 bg-white p-3 shadow-sm shadow-blue-950/5 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
                <textarea ref={input} id="legal-question" value={question} onChange={event => setQuestion(event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }}
                  disabled={busy || loadingConversation} rows={3} placeholder="Escribe una pregunta o indica un artículo…"
                  className="min-h-24 min-w-0 flex-1 resize-none rounded-md px-2 py-1 text-base sm:min-h-28 leading-6 placeholder:text-slate-500 focus:outline-none disabled:opacity-60" />
                <button type="submit" disabled={busy || loadingConversation || question.trim().length < 3 || question.trim().length > LEGAL_QUESTION_LIMIT} aria-label="Enviar consulta" title="Enviar consulta (Enter)"
                  className="rounded-lg bg-blue-800 p-2.5 text-white hover:bg-blue-900 disabled:opacity-45">
                  <ArrowUp size={19} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-1 text-xs leading-5 text-slate-600">
                <p className="order-3 hidden sm:order-none sm:block">Enter para enviar · Mayús+Enter para nueva línea</p>
                <details className={styles.disclosure}>
                  <summary>Privacidad de las consultas</summary>
                  <p className="mt-1">Tu historial se guarda en tu cuenta. Si la IA está activada, se envían a OpenAI la consulta, preguntas recientes de esta conversación y los fragmentos recuperados. Usa casos ficticios, sin datos de clientes.</p>
                </details>
                <span className={`shrink-0 tabular-nums ${question.trim().length > LEGAL_QUESTION_LIMIT ? 'font-semibold text-red-800' : ''}`}>
                  {question.trim().length}/{LEGAL_QUESTION_LIMIT}
                </span>
              </div>
            </form>
            {!exchanges.length && !busy && <div className="mt-5 grid gap-2 sm:grid-cols-3" aria-label="Ejemplos de consulta">
              {examples.map(example => <button key={example} type="button" onClick={() => void send(example)}
                className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-blue-100 bg-white px-3 py-2.5 text-left text-sm text-blue-900 transition-colors hover:border-blue-300 hover:bg-blue-50">
                {example}<ArrowUpRight size={15} className="shrink-0 text-blue-600" aria-hidden="true" />
              </button>)}
            </div>}
          </div>
        </div>
      </section> : <section className="min-h-0 overflow-y-auto px-6 py-12 sm:px-12">
        <h1 className="text-3xl font-semibold tracking-tight text-blue-950">Acceso al asistente jurídico</h1>
        <p className="mt-4 max-w-lg text-sm leading-6 text-slate-700">El piloto todavía no está habilitado para esta cuenta. El administrador debe añadir tu correo a las cuentas autorizadas.</p>
      </section>}
    </div>

    <dialog ref={dialog} aria-labelledby="legal-panel-title" className={`${styles.drawer} fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-2xl border-l border-blue-100 bg-blue-50 text-slate-900 shadow-xl backdrop:bg-blue-950/25`}>
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-blue-100 bg-white px-5 py-4 sm:px-6">
          <div>
            <h2 id="legal-panel-title" className="text-xl font-semibold tracking-tight text-blue-950">{panel.kind === 'library' ? 'Biblioteca' : panel.kind === 'history' ? 'Historial' : 'Fuentes de la consulta'}</h2>
          </div>
          <form method="dialog">
            <button aria-label="Cerrar panel" className="rounded-md p-2 text-blue-900 hover:bg-blue-50"><X size={19} aria-hidden="true" /></button>
          </form>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          {panel.kind === 'history' ? history : panel.kind === 'library' ? <>
            {allowed && documents.length > 0 && <ul className="space-y-2">
              {documents.map(entry => <li key={entry.id} className="rounded-xl border border-blue-100 bg-white p-3">
                <p className="font-semibold text-blue-950">{entry.titulo}</p>
                <p className="mt-1 text-sm text-slate-700">Edición {entry.edicion}</p>
              </li>)}
            </ul>}
            <p className="text-sm leading-6 text-slate-700"><strong>Biblioteca pendiente de revisión.</strong> Esta prueba no acredita la vigencia actual de las normas ni sustituye el análisis profesional.</p>
            {allowed && <p className="text-sm leading-6 text-slate-700">Consulta un tema o artículo para recuperar los fragmentos y sus páginas en el PDF.</p>}
          </> : <>
            <p className="text-xs leading-5 text-slate-600">Biblioteca pendiente de revisión. Verifica la vigencia de las normas antes de aplicarlas.</p>
            {panel.kind === 'sources' && panel.reply.sources.map(source => <details key={source.id} className={`rounded-xl border border-blue-100 bg-white ${styles.disclosure}`}>
              <summary className="px-4 py-3 text-sm font-semibold text-blue-900">
                Artículo {source.articulo}{source.titulo && ` · ${source.titulo}`}<span className="ml-2 text-xs font-normal text-slate-600">{source.archivo_pdf ?? 'PDF'} p. {source.paginas_pdf.join(', ')} · parte {source.parte}/{source.total_partes}</span>
              </summary>
              {source.extracts?.length ? <div className="space-y-2 border-t border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-6">
                <p className="font-medium text-blue-950">Pasajes citados</p>
                {source.extracts.map(extract => <blockquote key={extract} className="break-words border-l-2 border-blue-200 pl-3">{extract}</blockquote>)}
              </div> : null}
              <p className="whitespace-pre-wrap break-words border-t border-blue-100 px-4 py-3 text-sm leading-7">{source.texto}</p>
            </details>)}
          </>}
        </div>
      </div>
    </dialog>
  </main>;
}

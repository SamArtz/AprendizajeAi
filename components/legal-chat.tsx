'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import { PanelLeft, ArrowUp, BookOpen, FileText, History, Layers, Plus, Scale, Trash2, X } from 'lucide-react';
import type { LegalReply } from '../lib/legal-chat';
import { LEGAL_QUESTION_LIMIT } from '../lib/legal-limits';
import AuthNav from './auth-nav';
import styles from './legal-chat.module.css';

type LegalDocument = { id: string; titulo: string; edicion: string; archivo_pdf?: string | null };
type Exchange = { question: string; reply: LegalReply };
type Conversation = { id: string; titulo: string };
type Panel = { kind: 'library' | 'history' } | { kind: 'sources'; reply: LegalReply };
const sidebarAction = 'inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-[15px] font-medium transition-colors disabled:opacity-50';

export default function LegalChat({ signedIn, documents }: { signedIn: boolean; documents: LegalDocument[] }) {
  const [conversationId, setConversationId] = useState<string>();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [question, setQuestion] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [submittedQuestion, setSubmittedQuestion] = useState('');
  const busy = Boolean(submittedQuestion);
  const [longWait, setLongWait] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<Panel>({ kind: 'library' });
  const transcript = useRef<HTMLDivElement>(null);
  const latestExchange = useRef<HTMLElement>(null);
  const pending = useRef<HTMLDivElement>(null);
  const scrollTarget = useRef<'latest' | 'pending' | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!busy) return;
    const timer = window.setTimeout(() => setLongWait(true), 4500);
    return () => window.clearTimeout(timer);
  }, [busy]);

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [question, busy]);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!signedIn) return;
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
  }, [signedIn]);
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
    {historyError && <p role="alert" className="px-2 text-[13px] leading-5 text-red-800">{historyError}</p>}
    {!historyError && !conversations.length && <p className="px-2 text-[15px] text-[#bfcbda]">Aún no hay conversaciones.</p>}
    <ul className="space-y-1">
      {conversations.map(entry => <li key={entry.id} className="flex items-center gap-1">
        <button type="button" disabled={busy || loadingConversation} onClick={() => void openConversation(entry.id)}
          aria-current={entry.id === conversationId ? 'true' : undefined}
          className="min-w-0 flex-1 truncate rounded-md px-2 py-2 text-left text-[15px] text-inherit transition-colors hover:bg-[#293e56] aria-current:bg-[#293e56] disabled:opacity-60"
          title={entry.titulo}>{entry.titulo}</button>
        <button type="button" disabled={busy || loadingConversation} onClick={() => void deleteConversation(entry)}
          aria-label={`Eliminar conversación: ${entry.titulo}`}
          className="shrink-0 rounded-md p-2 text-[#bfcbda] transition-colors hover:bg-red-50 hover:text-red-800 disabled:opacity-60">
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </li>)}
    </ul>
  </>;

  async function send() {
    const text = question.trim();
    if (loadingConversation || controller.current || text.length < 3 || text.length > LEGAL_QUESTION_LIMIT) return;
    const request = new AbortController();
    controller.current = request;
    scrollTarget.current = 'pending';
    setQuestion('');
    setLongWait(false);
    setSubmittedQuestion(text);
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
      if (data.conversation) {
        setConversationId(data.conversation.id);
        setConversations(current => [data.conversation, ...current.filter(entry => entry.id !== data.conversation.id)]);
        setExchanges(data.exchanges);
      } else {
        setExchanges(current => [...current, { question: text, reply: data }]);
      }
      setQuestion('');
    } catch (e) {
      scrollTarget.current = null;
      if (!request.signal.aborted) {
        setQuestion(text);
        setError(e instanceof Error ? e.message : 'No se pudo conectar.');
      }
    } finally {
      controller.current = null;
      if (!request.signal.aborted) {
        setSubmittedQuestion('');
      }
    }
  }

  return <main aria-label="Asistente jurídico" className={`flex h-dvh flex-col ${styles.workspace}`}>
    <div className={styles.glassFrame}>
    <header className={`shrink-0 ${styles.glassHeader}`}>
      <nav aria-label="Área privada" className="flex min-h-16 items-center gap-3 px-4 sm:gap-8 sm:px-7">
        <button type="button" aria-expanded={sidebarOpen} aria-controls="consulta-sidebar"
          aria-label={sidebarOpen ? 'Ocultar barra de consultas' : 'Mostrar barra de consultas'}
          onClick={() => setSidebarOpen(open => !open)}
          className="rounded-lg p-2 text-(--adaptia-off-white) hover:bg-[#f9f8f6]/10">
          <PanelLeft size={20} aria-hidden="true" />
        </button>
        <Link href="/chat-juridico" className="inline-flex items-center gap-1.5 rounded-lg bg-(--adaptia-off-white) px-2.5 py-1.5 font-bold tracking-tight text-black hover:bg-[#f9f8f6] sm:text-lg">
          <Layers size={17} aria-hidden="true" />adaptia.
        </Link>
        <span className="flex-1 border-l border-(--adaptia-line) pl-3 text-[13px] font-medium text-(--adaptia-off-white) sm:text-[15px]">
          Asistente jurídico
        </span>
      </nav>
    </header>

    <div className={`grid min-h-0 flex-1 ${sidebarOpen ? 'grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[17rem_minmax(0,1fr)] md:grid-rows-1' : 'grid-cols-1 grid-rows-1'}`}>
      <aside id="consulta-sidebar" aria-label="Herramientas de consulta" className={`${sidebarOpen ? 'flex' : 'hidden'} min-h-0 flex-wrap items-center gap-2 border-b border-(--adaptia-line) px-3 py-2 md:flex-nowrap md:flex-col md:items-stretch md:border-r md:border-b-0 md:px-4 md:py-6 ${styles.glassSidebar}`}>
        <button type="button" disabled={busy || loadingConversation} onClick={newConsultation} className={sidebarAction + " bg-(--adaptia-off-white) text-black hover:bg-[#f9f8f6]"}>
          <Plus size={17} aria-hidden="true" />Nueva consulta
        </button>
        <button type="button" onClick={() => openPanel({ kind: 'library' })} className={sidebarAction + ' text-(--adaptia-off-white) hover:bg-[#f9f8f6]/10'}>
          <BookOpen size={17} aria-hidden="true" />Biblioteca
        </button>
        {signedIn && <>
          <button type="button" onClick={() => openPanel({ kind: 'history' })} className={sidebarAction + ' text-(--adaptia-off-white) hover:bg-[#f9f8f6]/10 md:hidden'}>
            <History size={17} aria-hidden="true" />Historial
          </button>
          <section aria-label="Historial" className="mt-3 hidden min-h-0 flex-1 overflow-y-auto border-t border-(--adaptia-line) pt-4 md:block">
            <h2 className="mb-3 px-2 text-[13px] font-semibold tracking-wide text-(--adaptia-off-white)">Historial</h2>
            {history}
          </section>
        </>}
        <AuthNav profileOnly />
      </aside>

      <section aria-label="Consultas jurídicas" className={`flex min-h-0 min-w-0 flex-col ${styles.glassContent}`}>
        <div ref={transcript} className="min-h-0 overflow-y-auto overscroll-contain">
          <div aria-live="polite" aria-relevant="additions text" className={exchanges.length || busy ? 'mx-auto max-w-5xl space-y-7 px-4 py-6 sm:px-8' : undefined}>
            {exchanges.map((exchange, index) => {
              const latest = index === exchanges.length - 1;
              return <article key={`${conversationId}-${index}`} ref={latest ? latestExchange : undefined}
                className={`space-y-3 ${latest ? styles.messageEnter : ''}`}>
                <p className={styles.questionBubble}>
                  <span className="sr-only">Tu pregunta: </span>{exchange.question}
                </p>
                <div className="space-y-3 rounded-2xl border border-[#d0ddeb] bg-(--adaptia-off-white) p-5 shadow-sm shadow-stone-950/5 sm:p-7">
                  <h2 className="text-[15px] font-semibold text-[#2a4364]">{exchange.reply.kind === 'conversation' ? 'Adaptia' : exchange.reply.generated ? 'Explicación con IA' : 'Consulta documental'}</h2>
                  <div className="break-words text-[18px] leading-8 sm:text-[19px] [&_h3]:font-semibold [&_h3]:mt-4 [&_p]:my-2 [&_ol]:list-decimal [&_ul]:list-disc [&_li]:ml-6 [&_hr]:my-4">
                    <ReactMarkdown skipHtml>{exchange.reply.answer.replace(/[ \t]*\([ \t]*\)(?=[ \t]*(?:[.,;:]|$))/gm, '')}</ReactMarkdown>
                  </div>
                  {exchange.reply.notice && <p className="text-[13px] leading-5 text-slate-600">{exchange.reply.notice}</p>}
                  {exchange.reply.sources.length > 0 && <button
                    type="button"
                    onClick={() => openPanel({ kind: 'sources', reply: exchange.reply })}
                    className="inline-flex items-center gap-2 rounded-md border border-[#bccfe5] bg-[#dfebf9] px-3 py-2 text-[15px] font-medium text-[#2a4364] hover:bg-[#cfdef2]"
                  >
                    <FileText size={15} aria-hidden="true" />Ver fuentes ({exchange.reply.sources.length})
                  </button>}
                  {exchange.reply.retrievedCount !== undefined && exchange.reply.retrievedCount > 0 && (
                    <p className="text-[13px] text-slate-600">{exchange.reply.retrievedCount} fragmentos recuperados para la consulta.</p>
                  )}
                </div>
              </article>;
            })}
            {busy && <div ref={pending} className={styles.messageEnter}>
              <p className={styles.questionBubble}>{submittedQuestion}</p>
              <p role="status" className={styles.waitingStatus} data-long-wait={longWait}>
                <span className={styles.waitingDots} aria-hidden="true"><i /><i /><i /></span>
                {longWait ? 'Sigo preparando la respuesta…' : 'Buscando fuentes…'}
              </p>
            </div>}
          </div>
        </div>

        <div className={exchanges.length || busy ? `mt-auto max-h-[55%] shrink-0 overflow-y-auto border-t border-(--adaptia-line) ${styles.conversationComposer}` : 'my-auto min-h-0 overflow-y-auto'}>
          <div className="mx-auto max-w-5xl px-4 py-4 sm:px-8 sm:py-6">
            {!exchanges.length && !busy && <div className={`mb-4 sm:mb-5 ${styles.hero} ${styles.messageEnter}`}>
              <div className="mb-5 flex items-center gap-2.5 text-base font-semibold tracking-tight">
                <span className="inline-flex rounded-lg border border-(--adaptia-line) bg-[#f9f8f6]/10 p-2">
                  <Scale size={18} aria-hidden="true" />
                </span>
                Investigación jurídica · El Salvador
              </div>
              <h1 className={styles.heroTitle}>
                ¿Qué necesitas investigar?
              </h1>
            </div>}
            <form className="mx-auto w-full max-w-2xl" onSubmit={event => { event.preventDefault(); void send(); }}>
              {error && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-[15px] text-red-800">{error}</p>}
              {question.trim().length > LEGAL_QUESTION_LIMIT && <p role="status" className="mb-2 text-[15px] text-red-800">
                La consulta supera los {LEGAL_QUESTION_LIMIT} caracteres. Puedes editarla antes de enviarla.
              </p>}
              <label htmlFor="legal-question" className="sr-only">Pregunta jurídica</label>
              <div className={`flex items-end gap-3 rounded-2xl p-3 ${styles.glassComposer}`}>
                <textarea ref={input} id="legal-question" value={question} onChange={event => setQuestion(event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }}
                  disabled={busy || loadingConversation} rows={1} placeholder="Escribe una pregunta o indica un artículo…"
                  className={`min-w-0 flex-1 resize-none rounded-md px-2 py-1 text-[18px] leading-7 text-black placeholder:text-black/75 focus:outline-none disabled:opacity-60 ${styles.questionInput}`} />
                <button type="submit" disabled={busy || loadingConversation || question.trim().length < 3 || question.trim().length > LEGAL_QUESTION_LIMIT} aria-label="Enviar consulta" title="Enviar consulta (Enter)"
                  className="rounded-lg bg-[#254778] p-2.5 text-[#f9f8f6] hover:bg-[#172c4b] disabled:opacity-45">
                  <ArrowUp size={19} aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </div>

    </div>

    <dialog ref={dialog} aria-labelledby="legal-panel-title" className={`${styles.drawer} fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-2xl border-l border-[#344459] bg-[#101c30] text-[#f9f8f6] shadow-xl backdrop:bg-[#172c4b]/25`}>
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-[#344459] bg-[#192a40] px-5 py-4 sm:px-6">
          <div>
            <h2 id="legal-panel-title" className="text-[22px] font-semibold tracking-tight text-[#f9f8f6]">{panel.kind === 'library' ? 'Biblioteca' : panel.kind === 'history' ? 'Historial' : 'Fuentes de la consulta'}</h2>
          </div>
          <form method="dialog">
            <button aria-label="Cerrar panel" className="rounded-md p-2 text-[#f9f8f6] hover:bg-[#293e56]"><X size={19} aria-hidden="true" /></button>
          </form>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          {panel.kind === 'history' ? history : panel.kind === 'library' ? <>
            <details className={`rounded-xl border border-[#344459] bg-[#192a40] p-3 text-[15px] leading-6 ${styles.disclosure}`}>
              <summary>Privacidad de las consultas</summary>
              <p className="mt-1">{signedIn ? "Tu historial se guarda en tu cuenta." : "Como visitante, tus consultas se muestran en esta página y se pierden al recargar. Cada consulta se procesa por separado."} Si la IA está activada, se envían al proveedor de IA configurado la consulta y los fragmentos recuperados{signedIn ? ", además de preguntas recientes de esta conversación" : ""}. Usa casos ficticios, sin datos de clientes.</p>
            </details>
            {documents.length > 0 && <ul className="space-y-2">
              {documents.map(entry => <li key={entry.id} className="rounded-xl border border-[#344459] bg-[#192a40] p-3">
                <p className="font-semibold text-[#f9f8f6]">{entry.titulo}</p>
                <p className="mt-1 text-[15px] text-[#c5cfdd]">Edición {entry.edicion}</p>
              </li>)}
            </ul>}
            <p className="text-[15px] leading-6 text-[#c5cfdd]"><strong>Biblioteca pendiente de revisión.</strong> Esta prueba no acredita la vigencia actual de las normas ni sustituye el análisis profesional.</p>

          </> : <>
            <p className="text-[13px] leading-5 text-[#bfcbda]">Biblioteca pendiente de revisión. Verifica la vigencia de las normas antes de aplicarlas.</p>
            {panel.kind === 'sources' && panel.reply.sources.map(source => <details key={source.id} className={`rounded-xl border border-[#344459] bg-[#192a40] ${styles.disclosure}`}>
              <summary className="px-4 py-3 text-[15px] font-semibold text-[#f9f8f6]">
                {/^\d+$/.test(source.id) && `Fuente ${source.id} · `}{source.articulo ? `Artículo ${source.articulo}${source.titulo ? ' · ' + source.titulo : ''}` : source.titulo}<span className="ml-2 text-[13px] font-normal text-[#bfcbda]">{source.archivo_pdf ?? 'PDF'} {source.paginas_pdf.length > 0 && `p. ${source.paginas_pdf.join(', ')}`}{source.articulo && ` · parte ${source.parte}/${source.total_partes}`}</span>
              </summary>
              {source.extracts?.length ? <div className="space-y-2 border-t border-[#344459] bg-[#101c30] px-4 py-3 text-[15px] leading-6">
                <p className="font-medium text-[#f9f8f6]">Pasajes citados</p>
                {source.extracts.map(extract => <blockquote key={extract} className="break-words border-l-2 border-[#bccfe5] pl-3">{extract}</blockquote>)}
              </div> : null}
              {source.texto.length > 700 ? <>
                {!source.extracts?.length && <p className="whitespace-pre-wrap break-words border-t border-[#344459] px-4 py-3 text-[15px] leading-6">
                  {source.texto.slice(0, 700).replace(/\s+\S*$/, '')}…
                </p>}
                <details className={`border-t border-[#344459] px-4 py-3 ${styles.disclosure} ${styles.fullFragment}`}>
                  <summary className="cursor-pointer text-[15px] font-medium">
                    <span>Ver fragmento completo</span>
                    <span>Reducir fragmento</span>
                  </summary>
                  <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-6">{source.texto}</p>
                </details>
              </> :
              <p className="whitespace-pre-wrap break-words border-t border-[#344459] px-4 py-3 text-[17px] leading-7">{source.texto.replace(/([^\s])(?=Art(?:ículo|\.)\s*\d+\s*[.:-])/giu, '$1\n\n')}</p>}
            </details>)}
          </>}
        </div>
      </div>
    </dialog>
  </main>;
}

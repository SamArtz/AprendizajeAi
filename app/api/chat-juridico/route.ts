import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '../../../lib/auth';
import { getPool } from '../../../lib/db';
import { LEGAL_QUESTION_LIMIT } from '../../../lib/legal-limits';
import { checkOrigin, isRateLimited } from '../../../lib/auth-request';
import {
  canGenerateLegalAnswer, readLegalQuery, generateLegalAnswer, buildDocumentaryAnswer,
  legalConversationId, legalProviderNotice, LegalProviderError, type LegalReply, type LegalSource,
} from '../../../lib/legal-chat';
import { searchLegalCorpus, splitLegalQuestion } from '../../../scripts/busqueda-juridica.mjs';

export const runtime = 'nodejs';
export const maxDuration = 60;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const dbFailure = () => json({ error: 'No se pudo acceder a la biblioteca o al historial. Revisa PostgreSQL y ejecuta npm run db:auth.' }, 503);

async function legalAccount() {
  const user = await getCurrentUser();
  if (!user) return json({ error: 'Inicia sesión para continuar.' }, 401);
  return user;
}

export async function GET(request: Request) {
  try {
    const user = await legalAccount();
    if (user instanceof Response) return user;
    const id = new URL(request.url).searchParams.get('id');
    const pool = getPool();
    if (id === null) {
      const { rows } = await pool.query(
        'SELECT id,titulo FROM conversaciones_juridicas WHERE usuario_id=$1 ORDER BY actualizado_en DESC,id', [user.id],
      );
      return json({ conversations: rows });
    }
    if (!legalConversationId.test(id)) return json({ error: 'Conversación inválida.' }, 400);
    const { rows } = await pool.query(
      'SELECT turnos FROM conversaciones_juridicas WHERE usuario_id=$1 AND id=$2', [user.id, id],
    );
    return rows.length ? json({ exchanges: rows[0].turnos }) : json({ error: 'Conversación no encontrada.' }, 404);
  } catch {
    return dbFailure();
  }
}

export async function DELETE(request: Request) {
  if (!checkOrigin(request)) return json({ error: 'Origen no permitido.' }, 403);
  try {
    const user = await legalAccount();
    if (user instanceof Response) return user;
    const id = new URL(request.url).searchParams.get('id');
    if (!id || !legalConversationId.test(id)) return json({ error: 'Conversación inválida.' }, 400);
    const result = await getPool().query('DELETE FROM conversaciones_juridicas WHERE usuario_id=$1 AND id=$2', [user.id, id]);
    return result.rowCount ? json({ deleted: true }) : json({ error: 'Conversación no encontrada.' }, 404);
  } catch {
    return dbFailure();
  }
}

type Match = LegalSource & { tipo?: string; habilitada_consultas: boolean; notas?: unknown };

async function answerQuestion(question: string, previousQuestions: string[], documentId?: string): Promise<LegalReply> {
  const pool = getPool();
  const lastQuestion = previousQuestions.at(-1);
  const contextual = lastQuestion && /^(?:¿\s*)?(?:y\b|entonces\b|en ese caso\b)/iu.test(question);
  const searchText = contextual && !/\bart(?:[íi]culos?|\.)?\s*\d/iu.test(lastQuestion)
    ? `${question} ${lastQuestion}` : question;
  const topics = splitLegalQuestion(question);
  const result = await searchLegalCorpus(pool, searchText, documentId, topics);
  const matches: Match[] = result.matches;
  const { ambiguous, missingReferences, truncated } = result;

  const sources = matches.map(({ id, articulo, parte, total_partes, texto, paginas_pdf, titulo, archivo_pdf, version }) => (
    { id: `${version ?? ''}:${id}`, articulo, parte, total_partes, texto, paginas_pdf, titulo, archivo_pdf, version }
  ));
  const base = { sources, generated: false, version: sources[0]?.version ?? '', retrievedCount: sources.length };
  const gaps = [
    missingReferences.length ? `Artículos no recuperados: ${missingReferences.join(', ')}.` : '',
    truncated ? 'La selección no contiene todos los fragmentos de los artículos solicitados.' : '',
  ].filter(Boolean).join(' ');
  const withGaps = (notice: string) => [notice, gaps].filter(Boolean).join(' ');

  function documentaryReply() {
    const { answer, sources: citedSources } = buildDocumentaryAnswer(topics, sources);
    return { answer, sources: citedSources };
  }

  if (!sources.length) return {
    ...base, answer: 'No encontré fragmentos que respalden una respuesta. Prueba con un término más específico o menciona la ley junto al número de artículo.',
    notice: withGaps('La ausencia de coincidencias no significa que no exista una norma.'),
  };
  if (ambiguous) return {
    ...base, answer: 'Encontré ese número de artículo en más de una ley. Puedes precisar el nombre de la ley o el tema en tu próxima pregunta.',
    notice: 'Los fragmentos están identificados por documento.',
  };
  if (result.missingProtection) return {
    ...base, ...documentaryReply(),
    notice: withGaps('Falta el artículo 113 del Código de Trabajo para determinar el efecto del despido durante el embarazo.'),
  };
  if (matches.every(match => match.tipo === 'antecedente')) return {
    ...base, answer: 'Estos fragmentos pertenecen a un antecedente del Decreto 498, derogado por el artículo 61 del Decreto 426.',
    notice: 'Consulta documental histórica.',
  };
  const eligible = matches.filter(match => match.tipo !== 'antecedente' && canGenerateLegalAnswer(match.habilitada_consultas));
  if (!eligible.length) return {
    ...base, ...documentaryReply(),
    notice: withGaps('Modo documental: no se envió información a OpenAI.'),
  };
  if (!process.env.OPENAI_API_KEY) return {
    ...base, ...documentaryReply(),
    notice: withGaps('Consulta documental. Falta configurar OPENAI_API_KEY para generar una explicación.'),
  };
  const eligibleIds = new Set(eligible.map(match => `${match.version ?? ''}:${match.id}`));
  const notes = [...new Map(eligible.map(match => [match.version, { documento: match.titulo, notas: match.notas }])).values()];
  try {
    const generated = await generateLegalAnswer(question, sources.filter(source => eligibleIds.has(source.id)), notes, fetch, previousQuestions, { topics, missingReferences, truncated });
    return {
      ...base, answer: generated.answer, sources: generated.sources, generated: true,
      notice: withGaps(generated.insufficient ? 'La respuesta contiene puntos pendientes.' : 'Explicación documental. Vigencia pendiente de verificar.'),
    };
  } catch (error) {
    const diagnostic = legalProviderNotice(error);
    console.error('Chat jurídico: fallo de proveedor', { code: diagnostic.code, status: error instanceof LegalProviderError ? error.status : undefined });
    return {
      ...base, ...documentaryReply(),
      notice: withGaps(`Consulta documental. ${diagnostic.message}`),
    };
  }
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return json({ error: 'Origen no permitido.' }, 403);
  try {
    const user = await getCurrentUser();
    const query = await readLegalQuery(request);
    if (!query) return json({ error: `Escribe una consulta válida de entre 3 y ${LEGAL_QUESTION_LIMIT} caracteres.` }, 400);
    const { question, documentId, conversationId } = query;
    if (!user) {
      if (conversationId) return json({ error: 'Inicia sesión para continuar una conversación guardada.' }, 401);
      if (await isRateLimited('legal-chat-guest', 'public', 120)) {
        return json({ error: 'Se alcanzó el límite temporal de consultas públicas. Intenta de nuevo en unos minutos.' }, 429);
      }
      return json(await answerQuestion(question, [], documentId));
    }
    const pool = getPool();
    let previousQuestions: string[] = [];
    if (conversationId) {
      const { rows } = await pool.query(
        'SELECT turnos FROM conversaciones_juridicas WHERE usuario_id=$1 AND id=$2', [user.id, conversationId],
      );
      if (!rows.length) return json({ error: 'Conversación no encontrada.' }, 404);
      previousQuestions = rows[0].turnos.slice(-3).map((turn: { question: string }) => turn.question);
    }
    if (await isRateLimited('legal-chat', String(user.id))) return json({ error: 'Llegaste al límite de 10 consultas por 15 minutos. Intenta más tarde.' }, 429);
    const reply = await answerQuestion(question, previousQuestions, documentId);
    const id = conversationId ?? randomUUID();
    const turn = JSON.stringify([{ question, reply }]);
    const result = conversationId
      ? await pool.query(
        'UPDATE conversaciones_juridicas SET turnos=turnos || $3::jsonb, actualizado_en=now() WHERE usuario_id=$1 AND id=$2 RETURNING titulo,turnos',
        [user.id, id, turn],
      )
      : await pool.query(
        'INSERT INTO conversaciones_juridicas (usuario_id,id,titulo,turnos) VALUES ($1,$2,$3,$4::jsonb) RETURNING titulo,turnos',
        [user.id, id, question.slice(0, 100), turn],
      );
    if (!result.rows.length) return json({ error: 'Conversación no encontrada.' }, 404);
    return json({ ...reply, conversation: { id, titulo: result.rows[0].titulo }, exchanges: result.rows[0].turnos });
  } catch {
    return dbFailure();
  }
}

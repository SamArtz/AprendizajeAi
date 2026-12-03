import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '../../../lib/auth';
import { getPool } from '../../../lib/db';
import { checkOrigin, isRateLimited } from '../../../lib/auth-request';
import {
  canUseLegalChat, canGenerateLegalAnswer, readLegalQuery, generateLegalAnswer,
  legalConversationId, legalProviderNotice, LegalProviderError, type LegalReply, type LegalSource,
} from '../../../lib/legal-chat';
import { searchLegalCorpus, searchLibrary } from '../../../scripts/busqueda-juridica.mjs';

export const runtime = 'nodejs';
export const maxDuration = 60;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const dbFailure = () => json({ error: 'No se pudo acceder a la biblioteca o al historial. Revisa PostgreSQL y ejecuta npm run db:auth.' }, 503);

async function legalAccount() {
  const user = await getCurrentUser();
  if (!user) return json({ error: 'Inicia sesión para continuar.' }, 401);
  if (!canUseLegalChat(user.email)) return json({ error: 'El piloto jurídico todavía no está habilitado para esta cuenta.' }, 403);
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
  let matches: Match[];
  let ambiguous = false;
  if (documentId) {
    const { version, matches: scoped } = await searchLibrary(pool, question, documentId);
    const { rows } = version ? await pool.query(
      "SELECT documento_original->'notas_legales' AS notas FROM biblioteca_juridica.versiones WHERE id=$1", [version.id],
    ) : { rows: [] };
    matches = scoped.slice(0, 8).map((fragment: LegalSource) => ({
      ...fragment, titulo: version.titulo, version: String(version.id), archivo_pdf: version.fuente?.archivo_pdf,
      tipo: version.fuente?.tipo, habilitada_consultas: version.habilitada_consultas, notas: rows[0]?.notas,
    }));
  } else {
    const lastQuestion = previousQuestions.at(-1);
    const contextual = lastQuestion && /^(?:¿\s*)?(?:y\b|entonces\b|en ese caso\b)/iu.test(question);
    const searchText = contextual && !/\bart(?:[íi]culos?|\.)?\s*\d/iu.test(lastQuestion)
      ? `${question} ${lastQuestion}`.slice(0, 500) : question;
    ({ matches, ambiguous } = await searchLegalCorpus(pool, searchText));
  }

  const sources = matches.map(({ id, articulo, parte, total_partes, texto, paginas_pdf, titulo, archivo_pdf, version }) => (
    { id, articulo, parte, total_partes, texto, paginas_pdf, titulo, archivo_pdf, version }
  ));
  const base = { sources, generated: false, version: sources[0]?.version ?? '' };

  if (!sources.length) return {
    ...base, answer: 'No encontré fragmentos que respalden una respuesta. Prueba con un término más específico o menciona la ley junto al número de artículo.',
    notice: 'La ausencia de coincidencias no significa que no exista una norma.',
  };
  if (ambiguous) return {
    ...base, answer: 'Encontré ese número de artículo en más de una ley. Puedes precisar el nombre de la ley o el tema en tu próxima pregunta.',
    notice: 'Los fragmentos están identificados por documento.',
  };
  if (matches.every(match => match.tipo === 'antecedente')) return {
    ...base, answer: 'Estos fragmentos pertenecen a un antecedente del Decreto 498, derogado por el artículo 61 del Decreto 426.',
    notice: 'Consulta documental histórica.',
  };
  const eligible = matches.filter(match => match.tipo !== 'antecedente' && canGenerateLegalAnswer(match.habilitada_consultas));
  if (!eligible.length) return {
    ...base, answer: 'Encontré fragmentos relacionados con tu consulta. Puedes revisarlos en las fuentes.',
    notice: 'Modo documental: no se envió información a OpenAI.',
  };
  if (!process.env.OPENAI_API_KEY) return {
    ...base, answer: 'Encontré fragmentos relacionados. Para generar una explicación con IA, falta configurar OPENAI_API_KEY en el servidor.',
    notice: 'Consulta documental.',
  };
  const eligibleIds = new Set(eligible.map(match => match.id));
  const notes = [...new Map(eligible.map(match => [match.version, { documento: match.titulo, notas: match.notas }])).values()];
  try {
    const generated = await generateLegalAnswer(question, sources.filter(source => eligibleIds.has(source.id)), notes, fetch, previousQuestions);
    return {
      ...base, answer: generated.answer, sources: generated.sources, generated: true,
      notice: generated.insufficient ? 'El material recuperado no permite una conclusión completa.' : 'Explicación documental. Vigencia pendiente de verificar.',
    };
  } catch (error) {
    const diagnostic = legalProviderNotice(error);
    console.error('Chat jurídico: fallo de proveedor', { code: diagnostic.code, status: error instanceof LegalProviderError ? error.status : undefined });
    return { ...base, answer: diagnostic.message, notice: `Diagnóstico: OPENAI_${diagnostic.code.toUpperCase().replaceAll('-', '_')}. Se conservan las fuentes para revisión.` };
  }
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return json({ error: 'Origen no permitido.' }, 403);
  try {
    const user = await legalAccount();
    if (user instanceof Response) return user;
    const query = await readLegalQuery(request);
    if (!query) return json({ error: 'Escribe una consulta válida de entre 3 y 500 caracteres.' }, 400);
    const { question, documentId, conversationId } = query;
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

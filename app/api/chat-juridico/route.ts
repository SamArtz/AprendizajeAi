import { randomUUID } from 'node:crypto';
import { answerWithBedrock, BedrockChatError } from '../../../lib/bedrock-chat';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '../../../lib/auth';
import { getPool } from '../../../lib/db';
import { LEGAL_QUESTION_LIMIT } from '../../../lib/legal-limits';
import { checkOrigin, isRateLimited } from '../../../lib/auth-request';
import { legalConversationId, readLegalQuery } from '../../../lib/legal-chat';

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

export async function POST(request: Request) {
  if (!checkOrigin(request)) return json({ error: 'Origen no permitido.' }, 403);
  try {
    const user = await getCurrentUser();
    const query = await readLegalQuery(request);
    if (!query) return json({ error: `Escribe una consulta válida de entre 3 y ${LEGAL_QUESTION_LIMIT} caracteres.` }, 400);
    const { question, documentId, conversationId } = query;
    if (documentId) return json({ error: 'La base de Bedrock consulta el conjunto del piloto. Omite el filtro de documento.' }, 400);
    if (!user) {
      if (conversationId) return json({ error: 'Inicia sesión para continuar una conversación guardada.' }, 401);
      if (await isRateLimited('legal-chat-guest', 'public', 120)) {
        return json({ error: 'Se alcanzó el límite temporal de consultas públicas. Intenta de nuevo en unos minutos.' }, 429);
      }
      return json(await answerWithBedrock(question));
    }
    const pool = getPool();
    let history: string[] = [];
    if (conversationId) {
      const { rows } = await pool.query(
        'SELECT turnos FROM conversaciones_juridicas WHERE usuario_id=$1 AND id=$2', [user.id, conversationId],
      );
      if (!rows.length) return json({ error: 'Conversación no encontrada.' }, 404);
      history = rows[0].turnos.slice(-4).map((turn: { question: string }) => turn.question);
    }
    if (await isRateLimited('legal-chat', String(user.id))) return json({ error: 'Llegaste al límite de 10 consultas por 15 minutos. Intenta más tarde.' }, 429);
    const reply = await answerWithBedrock(question, history);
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
  } catch (error) {
    if (error instanceof BedrockChatError) return json({ error: error.message }, 502);
    return dbFailure();
  }
}

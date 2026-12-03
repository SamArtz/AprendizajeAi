import { redirect } from 'next/navigation';
import { getCurrentUser } from '../../lib/auth';
import { canUseLegalChat } from '../../lib/legal-chat';
import { getPool } from '../../lib/db';
import { listLegalDocuments } from '../../scripts/busqueda-juridica.mjs';
import LegalChat from '../../components/legal-chat';

export default async function LegalChatPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/chat-juridico');
  const allowed = canUseLegalChat(user.email);
  const documents = allowed ? await listLegalDocuments(getPool()).catch(error => {
    if (error.code !== '42P01') console.error('No se pudo listar la biblioteca jurídica.');
    return [];
  }) : [];
  return <LegalChat allowed={allowed} documents={documents} />;
}

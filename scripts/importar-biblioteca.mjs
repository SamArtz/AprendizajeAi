import nextEnv from '@next/env';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { validateLibrary, importLibrary } from './biblioteca-juridica.mjs';

const args = process.argv.slice(2);
const validateOnly = args.includes('--validar');
const documents = args.filter(arg => arg !== '--validar');
const selection = documents[0] ?? 'codigo-trabajo';
if (documents.length > 1 || (selection !== '--lavado' && (selection.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(selection)))) {
  console.error('Uso: npm run db:juridica -- [documento | --lavado] [--validar]');
  process.exit(1);
}
const documentIds = selection === '--lavado'
  ? [426, 568, 749, 774, 777, 104, 844].map(number => `lavado-de-activos-decreto-${number}`)
  : [selection];
let validated;
try {
  validated = await Promise.all(documentIds.map(async documentId => {
    const [document, prepared] = await Promise.all([
      readFile(`datos-juridicos/leyes/${documentId}.json`, 'utf8'),
      readFile(`datos-juridicos/fragmentos/${documentId}.json`, 'utf8'),
    ]);
    const parsed = JSON.parse(document);
    if (parsed?.id !== documentId) throw new Error(`El ID de ${documentId} no coincide con el nombre de archivo.`);
    return validateLibrary(parsed, JSON.parse(prepared));
  }));
} catch (error) {
  console.error(error.code === 'ENOENT' ? 'Falta un JSON. Revisa datos-juridicos/leyes y datos-juridicos/fragmentos.' : `Validación fallida: ${error.message}`);
  process.exit(1);
}
for (const entry of validated) {
  console.log(`${entry.document.id}: ${entry.articleCount} artículos y ${entry.fragmentCount} fragmentos validados.`);
}
if (validateOnly) {
  console.log('Solo validación: no se abrió conexión a PostgreSQL.');
  process.exit(0);
}
nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
if (!process.env.DATABASE_URL && !process.env.PGUSER) {
  console.error('Configura DATABASE_URL o PGUSER y las credenciales de PostgreSQL en .env.');
  process.exit(1);
}
const pool = new pg.Pool({
  ...(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {
    host: process.env.PGHOST ?? 'localhost', port: Number(process.env.PGPORT ?? 5432),
    database: process.env.PGDATABASE ?? 'adaptia', user: process.env.PGUSER, password: process.env.PGPASSWORD,
  }), max: 1, connectionTimeoutMillis: 5000,
});
let client;
try {
  const schema = await readFile(new URL('../sql/biblioteca-juridica.sql', import.meta.url), 'utf8');
  client = await pool.connect();
  for (const entry of validated) {
    const result = await importLibrary(client, schema, entry);
    const status = result.imported ? `versión ${result.version} importada` : 'la misma versión ya estaba cargada';
    console.log(`${entry.document.id}: ${status}.`);
  }
  console.log('Biblioteca de prueba: pendiente de revisión y deshabilitada para consultas de IA.');
} catch (error) {
  console.error('No se completó la importación. Puedes repetir el comando tras revisar PostgreSQL, .env y permisos. Código:', error.code ?? 'desconocido');
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}

// Búsqueda interna de diagnóstico. No habilita documentos ni genera asesoría.
export function parseLegalSearch(input) {
  const query = input.trim();
  if (!query || query.length > 500) throw new Error('Escribe una búsqueda de entre 1 y 500 caracteres.');
  // Reconoce la referencia dentro de una pregunta, no solo como comando aislado.
  const references = [...query.matchAll(/\bart(?:[íi]culos?|\.)?\s*(\d+(?:\s*-\s*[a-z])?)\b/giu)]
    .map(match => match[1].replace(/\s/g, '').toUpperCase());
  const generic = new Set(['que','como','cual','cuales','cuanto','cuantos','cuanta','cuantas',
    'establece','establecen','dice','dicen','explica','explicame','puedes','podrias','favor',
    'calcula','calculan','calcular','calculo','necesito','saber','sobre','respecto']);
  const terms = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .match(/[\p{L}\p{N}]+/gu)?.filter(word => !generic.has(word)).join(' ') ?? '';
  return { references: [...new Set(references)], terms };
}
export async function listLegalDocuments(client) {
  const { rows } = await client.query(`SELECT id, titulo, edicion, archivo_pdf FROM (
      SELECT DISTINCT ON (documento_id) documento_id AS id, titulo, edicion,
        documento_original->'fuente'->>'tipo' AS tipo,
        documento_original->'fuente'->>'archivo_pdf' AS archivo_pdf
      FROM biblioteca_juridica.versiones ORDER BY documento_id, biblioteca_juridica.versiones.id DESC
    ) documentos ORDER BY (tipo = 'antecedente') NULLS FIRST, id`);
  return rows;
}
export async function searchLibrary(client, input, documentId = 'codigo-trabajo') {
  const { references, terms } = parseLegalSearch(input);
  const latest = await client.query(`SELECT id,titulo,edicion,estado_revision,habilitada_consultas,
    documento_original->'fuente' AS fuente
    FROM biblioteca_juridica.versiones WHERE documento_id = $1 ORDER BY id DESC LIMIT 1`, [documentId]);
  const version = latest.rows[0];
  if (!version) return { version: null, matches: [], mode: 'sin-biblioteca' };
  if (references.length) {
    const result = await client.query(`SELECT id,articulo,parte,total_partes,texto,paginas_pdf,
      encabezado_precedente FROM biblioteca_juridica.fragmentos
      WHERE version_id=$1 AND articulo = ANY($2::text[])
      ORDER BY array_position($2::text[],articulo),parte`, [version.id, references]);
    return { version, matches: result.rows, mode: 'articulo-exacto' };
  }
  // OR permite encontrar material aunque la pregunta tenga palabras ausentes del PDF.
  // Se priorizan coincidencias con todos los términos y después la relevancia textual.
  const result = await client.query(`WITH terminos AS (
      SELECT plainto_tsquery('spanish',$2) AS todos
    ), consulta AS (
      SELECT todos, replace(todos::text,' & ',' | ')::tsquery AS alguno FROM terminos
    )
    SELECT f.id,f.articulo,f.parte,f.total_partes,f.texto,f.paginas_pdf,f.encabezado_precedente,
      (to_tsvector('spanish',f.texto) @@ c.todos) AS coincide_todo,
      ts_rank_cd(to_tsvector('spanish',f.texto),c.alguno,32) AS relevancia
    FROM biblioteca_juridica.fragmentos f CROSS JOIN consulta c
    WHERE f.version_id=$1 AND to_tsvector('spanish',f.texto) @@ c.alguno
    ORDER BY coincide_todo DESC,relevancia DESC,f.articulo,f.parte LIMIT 5`, [version.id, terms]);
  return { version, matches: result.rows, mode: 'texto' };
}

export async function searchLegalCorpus(client, input) {
  const { references, terms } = parseLegalSearch(input.replace(/\bdecreto\s+(?:n[.º°o]*\s*)?\d+/giu, '').trim() || input);
  const decree = input.match(/\bdecreto\s+(?:n[.º°o]*\s*)?(\d+)/iu)?.[1] ?? null;
  const labor = /\bc[oó]digo\s+de\s+trabajo\b/iu.test(input);
  const { rows } = await client.query(`WITH versiones AS (
    SELECT DISTINCT ON (documento_id) id, documento_id, titulo, habilitada_consultas,
      documento_original->'fuente'->>'tipo' AS tipo,
      documento_original->'fuente'->>'archivo_pdf' AS archivo_pdf,
      documento_original->'notas_legales' AS notas
    FROM biblioteca_juridica.versiones
    ORDER BY documento_id,id DESC
  ), palabras AS (
    SELECT plainto_tsquery('spanish',$1) AS todas
  ), consulta AS (
    SELECT todas, replace(todas::text,' & ',' | ')::tsquery AS alguna FROM palabras
  )
  SELECT f.id,f.articulo,f.parte,f.total_partes,f.texto,f.paginas_pdf,
    v.id::text AS version,v.titulo,v.archivo_pdf,v.tipo,v.habilitada_consultas,v.notas
  FROM versiones v JOIN biblioteca_juridica.fragmentos f ON f.version_id=v.id
  CROSS JOIN consulta c
  WHERE ($3::text IS NULL OR v.documento_id = 'lavado-de-activos-decreto-' || $3)
    AND (NOT $4::boolean OR v.documento_id = 'codigo-trabajo')
    AND (v.tipo IS DISTINCT FROM 'antecedente' OR $3::text IS NOT NULL)
    AND ((cardinality($2::text[]) > 0 AND f.articulo = ANY($2))
      OR (cardinality($2::text[]) = 0 AND to_tsvector('spanish',f.texto) @@ c.alguna))
  ORDER BY array_position($2::text[],f.articulo),
    (to_tsvector('spanish',f.texto) @@ c.todas) DESC,
    ts_rank_cd(to_tsvector('spanish',f.texto),c.alguna,32) DESC,
    v.documento_id,f.articulo,f.parte
  LIMIT 8`, [terms, references, decree, labor]);
  return { matches: rows, ambiguous: references.length > 0 && !decree && !labor
    && new Set(rows.map(row => row.version)).size > 1 };
}

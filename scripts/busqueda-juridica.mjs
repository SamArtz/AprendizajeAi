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

// Relaciones cotejadas en LN7.pdf. Cada vínculo apunta al fragmento que contiene
// la disposición específica o la excepción aplicable a la regla general.
const decreto426Links = {
  '18:1': [{ articulo: '32', parte: 2 }],
  '20:1': [{ articulo: '22', parte: 1 }],
  '23:1': [{ articulo: '22', parte: 1 }],
  '27:1': [{ articulo: '43', parte: 1 }],
  '32:2': [{ articulo: '18', parte: 1 }],
  '43:1': [{ articulo: '27', parte: 1 }],
};

async function includeRelatedProvisions(client, ranked, input) {
  const links = new Map();
  const key = row => `${row.version}:${row.articulo}:${row.parte}`;
  const professional = /\b(?:abogad[oa]s?|notari[oa]s?|contador(?:a|as|es)?|auditor(?:a|as|es)?)\b/iu.test(input);
  for (const row of ranked.slice(0, 6)) {
    if (row.documento_id !== 'lavado-de-activos-decreto-426') continue;
    const targets = decreto426Links[`${row.articulo}:${row.parte}`] ?? [];
    if (targets.length) links.set(key(row), targets.map(target => ({ version: row.version, ...target })));
  }
  // El art. 7.7 define a estos profesionales y el art. 22 protege la excepción
  // aun cuando el ranking inicial solo encuentre supervisión o reglas generales.
  const professionalAnchor = professional && ranked.find(row =>
    row.documento_id === 'lavado-de-activos-decreto-426'
    && ['7', '12', '20', '22', '23', '24'].includes(row.articulo));
  if (professionalAnchor) {
    const { version } = professionalAnchor;
    links.set(key(professionalAnchor), [
      { version, articulo: '7', parte: 3 },
      { version, articulo: '22', parte: 1 },
      { version, articulo: '12', parte: 2 },
      { version, articulo: '24', parte: 1 },
    ]);
  }
  if (!links.size) return ranked;

  const { rows } = await client.query(`SELECT f.id,f.articulo,f.parte,f.total_partes,f.texto,f.paginas_pdf,
    f.version_id::text AS version
    FROM jsonb_to_recordset($1::jsonb) AS r(version bigint, articulo text, parte integer)
    JOIN biblioteca_juridica.fragmentos f
      ON f.version_id=r.version AND f.articulo=r.articulo AND f.parte=r.parte`, [JSON.stringify([...new Map([...links.values()].flat().map(link => [key(link), link])).values()])]);

  const related = new Map(rows.map(row => [key(row), row]));
  function linkedFragments(row) {
    return (links.get(key(row)) ?? []).flatMap(link => {
      const fragment = related.get(key(link));
      return fragment ? [{ ...row, ...fragment }] : [];
    });
  }
  const required = professionalAnchor ? linkedFragments(professionalAnchor) : [];
  const expanded = [...required, ...ranked.flatMap(row => [row, ...linkedFragments(row)])];
  const seen = new Set();
  return expanded.filter(row => {
    const key = `${row.version}:${row.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

/**
 * @param {import('pg').Pool | import('pg').Client} client
 * @param {string} input
 * @param {string | null} [documentId]
 */
export async function searchLegalCorpus(client, input, documentId = null) {
  const searchText = documentId ? input : input.replace(/\bdecreto\s+(?:n[.º°o]*\s*)?\d+/giu, '').trim() || input;
  const { references, terms } = parseLegalSearch(searchText);
  const decree = documentId ? null : input.match(/\bdecreto\s+(?:n[.º°o]*\s*)?(\d+)/iu)?.[1] ?? null;
  const labor = !documentId && /\bc[oó]digo\s+de\s+trabajo\b/iu.test(input);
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
    v.id::text AS version,v.documento_id,v.titulo,v.archivo_pdf,v.tipo,v.habilitada_consultas,v.notas
  FROM versiones v JOIN biblioteca_juridica.fragmentos f ON f.version_id=v.id
  CROSS JOIN consulta c
  WHERE ($5::text IS NULL OR v.documento_id = $5)
    AND ($3::text IS NULL OR v.documento_id = 'lavado-de-activos-decreto-' || $3)
    AND (NOT $4::boolean OR v.documento_id = 'codigo-trabajo')
    AND (v.tipo IS DISTINCT FROM 'antecedente' OR $3::text IS NOT NULL OR $5::text IS NOT NULL)
    AND ((cardinality($2::text[]) > 0 AND f.articulo = ANY($2))
      OR (cardinality($2::text[]) = 0 AND to_tsvector('spanish',f.texto) @@ c.alguna))
  ORDER BY array_position($2::text[],f.articulo),
    (to_tsvector('spanish',f.texto) @@ c.todas) DESC,
    ts_rank_cd(to_tsvector('spanish',f.texto),c.alguna,32) DESC,
    v.documento_id,f.articulo,f.parte
  LIMIT 8`, [terms, references, decree, labor, documentId]);
  const matches = references.length ? rows : await includeRelatedProvisions(client, rows, searchText);
  return { matches, ambiguous: references.length > 0 && !documentId && !decree && !labor
    && new Set(rows.map(row => row.version)).size > 1 };
}

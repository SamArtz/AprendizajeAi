// Búsqueda interna de diagnóstico. No habilita documentos ni genera asesoría.
export function parseLegalSearch(input) {
  const query = input.trim();
  if (!query || query.length > 4001) throw new Error('Escribe una búsqueda de entre 1 y 4001 caracteres.');
  // Reconoce la referencia dentro de una pregunta, no solo como comando aislado.
  const references = [...query.matchAll(/\b(?:(?:art[íi]culos|arts\.?)\s*\d+(?:\s*-\s*[a-z])?(?:(?:\s*,\s*|\s+(?:y|e|o)\s+)\d+(?:\s*-\s*[a-z])?)*|(?:art[íi]culo|art\.?)\s*\d+(?:\s*-\s*[a-z])?)/giu)]
    .flatMap(match => (match[0].match(/\d+(?:\s*-\s*[a-z])?/giu) ?? [])
      .map(number => number.replace(/\s/g, '').toUpperCase()));
  const generic = new Set(['que','como','cual','cuales','cuanto','cuantos','cuanta','cuantas',
    'establece','establecen','dice','dicen','explica','explicame','puedes','podrias','favor',
    'calcula','calculan','calcular','calculo','necesito','saber','sobre','respecto']);
  const terms = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .match(/[\p{L}\p{N}]+/gu)?.filter(word => !generic.has(word)).join(' ') ?? '';
  return { references: [...new Set(references)], terms };
}
export function splitLegalQuestion(input) {
  const boundary = /\s*(?:[;!?¿]+|\.(?=\s+[A-ZÁÉÍÓÚ¿]))\s*|(?:,\s*(?:¿\s*)?|\s+(?:y|e)\s+(?:con\s+)?)(?=(?:(?:en\s+|bajo\s+)?qu[eé]|qui[eé]n(?:es)?|cu[aá]l(?:es)?|c[oó]mo|(?:por\s+)?cu[aá]nt[oa]s?|cu[aá]ndo|desde\s+cu[aá]ndo|a\s+partir\s+de\s+qu[eé]|sigue|puede|debe(?:mos)?|estamos\s+obligados|nombrar|designar|procede|conserva|corresponde|procede|tiene\s+derecho)(?!\p{L}))/iu;
  const segments = input.trim().split(boundary)
    .map(segment => segment.replace(/^[¿¡,\s]+|[,:\s]+$/gu, ''))
    .filter(segment => segment && !/^(?:fundamenta(?:me)?|fundamente|cita|cite|indica|indique|incluye)\s+(?:con\s+)?(?:los\s+)?art[íi]culos?(?:\s+(?:e|ex|exa|exac|exact|exact[oa]s?|aplicables|correspondientes|pertinentes))?(?:\s+(?:del\s+c[oó]digo\s+de\s+trabajo|de\s+la\s+ley(?:\s+aplicable)?|del\s+decreto\s+\d+))?[.?!…]*$/iu.test(segment));
  if (segments.length > 1 && /^(?:si|cuando|en (?:el|un) caso|f[ií]jate que|supongamos que|mira(?: este| el)? caso)\s/iu.test(segments[0])) {
    segments.splice(0, 2, `${segments[0]}, ${segments[1]}`);
  }
  if (segments.length <= 1) return segments.length ? segments : [input.trim()];
  // Conserva el texto restante cuando se supera el número de apartados.
  return [...segments.slice(0, 5), segments.slice(5).join('; ')].filter(Boolean);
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

async function includeRelatedProvisions(client, ranked, input, limit) {
  const links = new Map();
  const key = row => `${row.version}:${row.articulo}:${row.parte}`;
  const registration = /\b(?:inscri\p{L}*|registr\p{L}*)\b/iu.test(input) && /\bUIF\b/iu.test(input);
  const professional = /\b(?:abogad[oa]s?|notari[oa]s?|contador(?:a|as|es)?|auditor(?:a|as|es)?)\b/iu.test(input)
    || (/\b(?:despacho|bufete|firma jur[ií]dica|persona natural)\b/iu.test(input)
      && /\b(?:compraventas?|inmuebles?|creaci[oó]n de sociedades|constituci[oó]n|constituyamos|constituir)\b/iu.test(input));
  for (const row of ranked.slice(0, 6)) {
    if (row.documento_id !== 'lavado-de-activos-decreto-426') continue;
    const targets = decreto426Links[`${row.articulo}:${row.parte}`] ?? [];
    if (targets.length) links.set(key(row), targets.map(target => ({ version: row.version, ...target })));
  }
  // El art. 7.7 define a estos profesionales y el art. 22 protege la excepción
  // aun cuando el ranking inicial solo encuentre supervisión o reglas generales.
  const pep = /\b(?:PEP|personas?\s+expuestas?\s+pol[ií]ticamente|exministr[oa]s?)\b/iu.test(input);
  const pepAnchor = pep && ranked.find(row =>
    row.documento_id === 'lavado-de-activos-decreto-426' && ['10', '15', '19', '20'].includes(row.articulo));
  if (pepAnchor) {
    const { version } = pepAnchor;
    links.set(key(pepAnchor), [...(links.get(key(pepAnchor)) ?? []),
      { version, articulo: '19', parte: 1 },
      { version, articulo: '19', parte: 2 },
      { version, articulo: '10', parte: 1 },
      { version, articulo: '10', parte: 2 },
    ]);
  }
  const professionalAnchor = professional && ranked.find(row =>
    row.documento_id === 'lavado-de-activos-decreto-426'
    && ['7', '9', '12', '20', '22', '23', '24'].includes(row.articulo));
  if (professionalAnchor) {
    const { version } = professionalAnchor;
    links.set(key(professionalAnchor), [...(links.get(key(professionalAnchor)) ?? []),
      { version, articulo: '7', parte: 3 },
      { version, articulo: '22', parte: 1 },
      ...(registration ? [{ version, articulo: '9', parte: 1 }] : []),
      { version, articulo: '12', parte: 2 },
      { version, articulo: '24', parte: 1 },
    ]);
  }
  const registers = /\b(?:conserv\p{L}*|guard\p{L}*|elimin\p{L}*|destru\p{L}*)\b/iu.test(input)
    && /\b(?:registros?|transacciones|documentaci[oó]n|expedientes?|archivos?|datos de identificaci[oó]n)\b/iu.test(input);
  const actions = input.replace(/\bsin\s+(?:avis|revel|divulg)\p{L}*/giu, '');
  const reporting = /\breport\p{L}*\b/iu.test(input) && /\bUIF\b/iu.test(input) && actions !== input;
  const disclosure = /\b(?:avis\p{L}*|revel\p{L}*|divulg\p{L}*|confidencial\p{L}*)\b/iu.test(actions)
    && /\b(?:UIF|informaci[oó]n|requerimientos?)\b/iu.test(input);
  const recordsAnchor = (registers || disclosure || reporting) && ranked.find(row =>
    row.documento_id === 'lavado-de-activos-decreto-426');
  if (recordsAnchor) {
    const { version } = recordsAnchor;
    const records = registers ? [
      { version, articulo: '26', parte: 1 },
      { version, articulo: '26', parte: 2 },
      ...(/\b(?:infracci\p{L}*|sanci[oó]n\p{L}*|elimin\p{L}*|destru\p{L}*|incumpl\p{L}*)\b/iu.test(input)
        ? [{ version, articulo: '32', parte: 2 }] : []),
    ] : [];
    const confidential = disclosure ? [
      { version, articulo: '28', parte: 1 },
      { version, articulo: '32', parte: 1 },
      { version, articulo: '44', parte: 1 },
      { version, articulo: '44', parte: 2 },
    ] : [];
    const reports = reporting ? [
      { version, articulo: '24', parte: 1 },
      { version, articulo: '28', parte: 1 },
    ] : [];
    links.set(key(recordsAnchor), [...(links.get(key(recordsAnchor)) ?? []), ...records, ...confidential, ...reports]);
  }
  const beneficialOwnerAnchor = /\bbeneficiarios?\s+final(?:es)?\b/iu.test(input) && ranked.find(row =>
    row.documento_id === 'lavado-de-activos-decreto-426' && row.articulo === '15');
  if (beneficialOwnerAnchor) {
    const { version } = beneficialOwnerAnchor;
    links.set(key(beneficialOwnerAnchor), [...(links.get(key(beneficialOwnerAnchor)) ?? []),
      { version, articulo: '15', parte: 1 },
      { version, articulo: '15', parte: 2 },
    ]);
  }
  if (!links.size) return { preferred: ranked, required: [] };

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
  const required = [...(professionalAnchor ? linkedFragments(professionalAnchor) : []),
    ...(pepAnchor ? linkedFragments(pepAnchor) : []),
    ...(beneficialOwnerAnchor ? linkedFragments(beneficialOwnerAnchor) : []),
    ...(recordsAnchor ? linkedFragments(recordsAnchor) : [])];
  const expanded = [...required, ...ranked.flatMap(row => [row, ...linkedFragments(row)])];
  const seen = new Set();
  const preferred = expanded.filter(row => {
    const key = `${row.version}:${row.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
  return { preferred, required };
}

const evidenceLimit = 16;
const thematicLimit = 8;
const decreePattern = /\bdecreto\s+(?:n[.º°o]*\s*)?(\d+)/giu;

function namedDocuments(input) {
  const documents = [...input.matchAll(decreePattern)].map(match => `decreto:${match[1]}`);
  if (/\bc[oó]digo\s+de\s+trabajo\b/iu.test(input)) documents.push('codigo-trabajo');
  return [...new Set(documents)];
}

function fragmentKey(row) {
  return `${row.version}:${row.id}`;
}

async function rankLegalFragments(client, input, documentIds, limit) {
  const searchText = input.replace(decreePattern, '').trim() || input;
  const { references, terms } = parseLegalSearch(searchText);
  const { rows } = await client.query(`WITH versiones AS (
    SELECT DISTINCT ON (documento_id) id, documento_id, titulo, habilitada_consultas,
      documento_original->'fuente'->>'tipo' AS tipo,
      documento_original->'fuente'->>'archivo_pdf' AS archivo_pdf,
      documento_original->'notas_legales' AS notas
    FROM biblioteca_juridica.versiones
    WHERE cardinality($3::text[]) = 0 OR documento_id = ANY($3)
      OR ('decreto:' || (documento_original->'fuente'->>'decreto')) = ANY($3)
    ORDER BY documento_id,id DESC
  ), palabras AS (
    SELECT plainto_tsquery('spanish',$1) AS todas
  ), consulta AS (
    SELECT todas, replace(todas::text,' & ',' | ')::tsquery AS alguna FROM palabras
  ), encontrados AS (
    SELECT f.id,f.articulo,f.parte,f.total_partes,f.texto,f.paginas_pdf,
      v.id::text AS version,v.documento_id,v.titulo,v.archivo_pdf,v.tipo,v.habilitada_consultas,v.notas,
      array_position($2::text[],f.articulo) AS posicion,
      (to_tsvector('spanish',f.texto) @@ c.todas) AS coincide_todo,
      ts_rank_cd(to_tsvector('spanish',f.texto),c.alguna,32) AS relevancia
    FROM versiones v JOIN biblioteca_juridica.fragmentos f ON f.version_id=v.id
    CROSS JOIN consulta c
    WHERE (v.tipo IS DISTINCT FROM 'antecedente' OR cardinality($3::text[]) > 0)
      AND ((cardinality($2::text[]) > 0 AND f.articulo = ANY($2))
        OR (cardinality($2::text[]) = 0 AND to_tsvector('spanish',f.texto) @@ c.alguna))
  )
  SELECT id,articulo,parte,total_partes,texto,paginas_pdf,version,documento_id,titulo,
    archivo_pdf,tipo,habilitada_consultas,notas
  FROM encontrados
  ORDER BY CASE WHEN cardinality($2::text[]) > 0 THEN parte END, posicion,
    coincide_todo DESC,relevancia DESC,documento_id,articulo,parte
  LIMIT $4`, [terms, references, documentIds, limit + 1]);
  return { rows: rows.slice(0, limit), references, truncated: rows.length > limit };
}

async function addDocumentContext(client, seeds) {
  if (!seeds.length) return [];
  const byArticle = new Map();
  for (const row of seeds) {
    const key = `${row.version}:${row.articulo}`;
    if (!byArticle.has(key)) byArticle.set(key, row);
  }
  const anchors = [...byArticle.values()].filter(row => /^[0-9]+(?:-[A-Z])?$/iu.test(row.articulo)).map(({ version, articulo, parte, texto }) => ({ version, articulo, parte, texto }));
  // Sigue remisiones internas expresas y busca excepciones que remitan al
  // artículo recuperado, siempre dentro de su misma versión documental.
  const { rows } = await client.query(`SELECT s.version::text AS version, s.articulo AS ancla,
    f.id,f.articulo,f.parte,f.total_partes,f.texto,f.paginas_pdf
    FROM jsonb_to_recordset($1::jsonb) AS s(version bigint, articulo text, parte integer, texto text)
    CROSS JOIN LATERAL (
      SELECT f.*, CASE
        WHEN f.articulo = s.articulo THEN 2
        WHEN f.texto ~* ('art[ií]culo[[:space:]]+' || s.articulo || '[[:>:]]') THEN 0
        ELSE 1 END AS prioridad
      FROM biblioteca_juridica.fragmentos f
      WHERE f.version_id = s.version AND (
        (f.articulo = s.articulo AND abs(f.parte - s.parte) = 1)
        OR (f.texto ~* ('art[ií]culo[[:space:]]+' || s.articulo || '[[:>:]]')
          AND f.texto ~* '\\m(excepci[oó]n|excepto|excluid[oa]s?|salvo|sin perjuicio)\\M')
        OR (f.parte = 1 AND f.articulo IN (
          SELECT upper(ref[1]) FROM regexp_matches(s.texto,
            'art[ií]culo[[:space:]]+([0-9]+(?:-[a-z])?)(?:[[:space:]]+numeral[[:space:]]+[0-9]+)?[[:space:]]+(?:de (?:esta|la presente|la misma) ley|(?:de este|del presente|del mismo) c[oó]digo)\\M', 'gi') ref
        ))
      )
      ORDER BY prioridad, abs(f.parte - s.parte), f.articulo, f.parte
      LIMIT 2
    ) f`, [JSON.stringify(anchors)]);
  return rows.map(({ ancla, ...fragment }) => ({ ...byArticle.get(`${fragment.version}:${ancla}`), ...fragment }));
}

/**
 * @param {import('pg').Pool | import('pg').Client} client
 * @param {string} input
 * @param {string | null} [documentId]
 * @param {string[]} [topics]
 */
export async function searchLegalCorpus(client, input, documentId = null, topics = splitLegalQuestion(input)) {
  const scope = documentId ? [documentId] : namedDocuments(input);
  const exact = parseLegalSearch(input).references.length > 0;
  const overall = await rankLegalFragments(client, input, scope, exact ? evidenceLimit : thematicLimit);
  const ambiguous = !scope.length && overall.references.some(article =>
    new Set(overall.rows.filter(row => row.articulo === article).map(row => row.documento_id)).size > 1);
  const missingReferences = overall.references.filter(article => !overall.rows.some(row => row.articulo === article));
  // El Código usa «estado de gravidez». La consulta coloquial debe reservar
  // la protección específica aunque las reglas generales de despido rankeen más alto.
  const maternityDismissal = (!scope.length || scope.includes('codigo-trabajo'))
    && /\b(?:despid\p{L}*|desped\p{L}*|despido|termin\p{L}*|indemniz\p{L}*)\b/iu.test(input)
    && /\b(?:embaraz\p{L}*|gravidez|gestaci[oó]n|maternidad|post[ -]?natal)\b/iu.test(input);
  const laborScope = !scope.length || scope.includes('codigo-trabajo');
  const substitution = laborScope && /\b(?:sustituci[oó]n patronal|patrono sustituto|cambio de patrono)\b/iu.test(input);
  const compensation = laborScope && /\bindemniz\p{L}*\b/iu.test(input)
    && (substitution || /\b(?:tope|l[ií]mite|salario b[aá]sico diario)\b/iu.test(input));
  const absences = laborScope && /\b(?:falt[oó]|faltas|ausenc\p{L}*|inasistenc\p{L}*)(?!\p{L})/iu.test(input)
    && /\b(?:desped\p{L}*|despid\p{L}*|indemniz\p{L}*)\b/iu.test(input);
  const terminationBonus = laborScope && /\baguinaldo\b/iu.test(input) && /\b(?:despid\p{L}*|desped\p{L}*|terminaci[oó]n)\b/iu.test(input);
  const industrial = laborScope && /\b(?:planta industrial|f[áa]brica|industria manufacturera)\b/iu.test(input)
    && !/\b(?:agropecuari\p{L}*|agr[ií]col\p{L}*|ganader\p{L}*)\b/iu.test(input);
  const applicable = row => !industrial || row.documento_id !== 'codigo-trabajo' || !['89', '90', '92'].includes(row.articulo);
  const laborArticles = [
    ...(industrial && /\bnocturn\p{L}*\b/iu.test(input) ? ['161', '168'] : []),
    ...(industrial && /\b(?:horas? extras?|extraordinari\p{L}*|exceso de la jornada)\b/iu.test(input) ? ['169', '170'] : []),
    ...(industrial && /\b(?:descanso semanal|domingo)\b/iu.test(input) ? ['175'] : []),
    ...(maternityDismissal ? ['113'] : []),
    ...(substitution ? ['6'] : []),
    ...(compensation ? ['58'] : []),
    ...(absences ? ['50'] : []),
    ...(terminationBonus ? ['202'] : []),
    ...(laborScope && /\bdescont\p{L}*|\bdescuent\p{L}*/iu.test(input) && /\bsalari\p{L}*|\bprestacion\p{L}*|\bpago\b/iu.test(input) ? ['30'] : []),
    ...(laborScope && /\bvacaci[oó]n(?:es)?\s+proporcional(?:es)?\b/iu.test(input) ? ['187'] : []),
  ];
  const protection = laborArticles.length
    ? (await rankLegalFragments(client, laborArticles.map(article => `artículo ${article}`).join(' y '), ['codigo-trabajo'], evidenceLimit)).rows
    : [];
  const missingProtection = maternityDismissal && !protection.some(row => row.articulo === '113');
  missingReferences.push(...laborArticles.filter(article => !protection.some(row => row.articulo === article)));
  if (ambiguous || (exact && topics.length === 1)) {
    return { matches: [...new Map([...protection, ...overall.rows].filter(applicable).map(row => [fragmentKey(row), row])).values()].slice(0, evidenceLimit), ambiguous, missingReferences, missingProtection, truncated: overall.truncated };
  }

  const focused = [];
  if (topics.length > 1) {
    for (const topic of topics) {
      const named = documentId ? scope : namedDocuments(topic);
      focused.push(await rankLegalFragments(client, topic, named.length ? named : scope, 3));
    }
  }
  const { preferred, required } = await includeRelatedProvisions(client, overall.rows, input, evidenceLimit);
  if (!focused.length && !preferred.length && !protection.length) {
    return { matches: [], ambiguous, missingReferences, missingProtection, truncated: false };
  }

  const focusedRows = focused.flatMap(result => result.rows);
  const seeds = [...overall.rows.slice(0, 2), ...focused.flatMap(result => result.rows.slice(0, 1))];
  const context = await addDocumentContext(client, seeds);
  const linked = preferred.filter(row => !overall.rows.some(original => fragmentKey(original) === fragmentKey(row)));
  const exactRows = scope.length > 1 ? focused.flatMap(result =>
    result.rows.filter(row => result.references.includes(row.articulo))) : exact ? overall.rows : [];
  const firstExact = new Map();
  for (const row of exactRows) {
    const key = `${row.version}:${row.articulo}`;
    if (!firstExact.has(key)) firstExact.set(key, row);
  }
  const ordered = [
    ...protection,
    ...firstExact.values(),
    ...required,
    ...linked,
    ...focused.flatMap(result => result.rows.slice(0, 1)),
    ...context.slice(0, 4),
    ...focused.flatMap(result => result.rows.slice(1, 2)),
    ...exactRows,
    ...preferred,
    ...focusedRows,
  ];
  const unique = new Map();
  for (const row of ordered) if (!unique.has(fragmentKey(row))) unique.set(fragmentKey(row), row);
  const matches = [...unique.values()].filter(applicable).slice(0, evidenceLimit);
  for (const result of focused) {
    for (const article of result.references) {
      if (!result.rows.some(row => row.articulo === article && matches.some(match => fragmentKey(match) === fragmentKey(row)))) {
        missingReferences.push(article);
      }
    }
  }
  const exactOmitted = exactRows.some(row => !matches.some(match => fragmentKey(match) === fragmentKey(row)));
  return {
    matches, ambiguous, missingReferences: [...new Set(missingReferences)], missingProtection,
    truncated: exact && (overall.truncated || exactOmitted || focused.some(result => result.references.length && result.truncated)),
  };
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLegalSearch, searchLegalCorpus } from '../scripts/busqueda-juridica.mjs';
test('finds references inside complete Spanish questions and preserves letter suffixes', () => {
  for (const [query, expected] of [
    ['¿Qué establece el artículo 198 sobre el aguinaldo?', ['198']],
    ['Explícame el art. 308-A por favor', ['308-A']],
    ['¿Qué dicen el artículo 198 y el artículo 200?', ['198', '200']],
    ['art.198', ['198']],
    ['artículo 198, artículo 198', ['198']],
  ]) assert.deepEqual(parseLegalSearch(query).references, expected);
});
test('removes generic question verbs while retaining legal topics and amounts', () => {
  assert.equal(parseLegalSearch('¿Cómo se calcula el aguinaldo?').terms, 'se el aguinaldo');
  assert.equal(parseLegalSearch('aguinaldo').terms, 'aguinaldo');
  assert.equal(parseLegalSearch('salario de 500 dólares').terms, 'salario de 500 dolares');
  assert.deepEqual(parseLegalSearch('parte de mi salario').references, []);
});


test('includes related Decreto 426 provisions in thematic searches and preserves exact searches', async () => {
  const seed = (articulo, version = '2', documento_id = 'lavado-de-activos-decreto-426') => ({
    id: `${version}-${articulo}`, articulo, parte: 1, version, documento_id, titulo: 'Título de prueba',
  });
  const article27 = seed('27');
  const article18 = seed('18');
  const unrelated = seed('27', '1', 'codigo-trabajo');
  const article43 = seed('43');
  const article32 = { ...seed('32'), parte: 2, paginas_pdf: [24] };
  const query = async (rows, linked, question) => {
    let calls = 0;
    const client = { async query(_sql, params) {
      calls++;
      if (calls === 1) return { rows };
      assert.equal(calls, 2);
      assert.deepEqual(JSON.parse(params[0]), linked.map(({ version, articulo, parte }) => ({ version, articulo, parte })));
      return { rows: linked };
    } };
    const result = await searchLegalCorpus(client, question);
    assert.equal(calls, linked.length ? 2 : 1);
    return result.matches;
  };

  const border = await query([article27, seed('40'), unrelated], [article43], '¿Qué pena enfrenta un viajero que omite declarar efectivo en aduanas?');
  assert.deepEqual(border.map(row => row.id), [article27.id, article43.id, '2-40', unrelated.id]);
  const closure = await query([seed('15'), article18], [article32], '¿Qué infracción comete un banco si cierra una cuenta antes del plazo?');
  assert.deepEqual(closure.at(-1)?.paginas_pdf, [24]);
  const exact = await query([article27], [], 'artículo 27 del Decreto 426');
  assert.deepEqual(exact, [article27]);
});


test('reserves the applicable definition, exception, supervisor and deadlines for individual professionals', async () => {
  const document = { version: '2', documento_id: 'lavado-de-activos-decreto-426' };
  const fragment = (articulo, parte = 1) => ({ ...document, id: `${articulo}-${parte}`, articulo, parte });
  const ranked = [fragment('9', 2), fragment('24'), fragment('12', 2), fragment('15', 2), fragment('20'), fragment('15')];
  const essential = [fragment('7', 3), fragment('22'), fragment('12', 2), fragment('24')];
  let calls = 0;
  const client = { async query(_sql, params) {
    if (++calls === 1) return { rows: ranked };
    const requested = JSON.parse(params[0]).map(row => `${row.articulo}-${row.parte}`);
    assert.deepEqual(new Set(requested), new Set(essential.map(row => row.id)));
    return { rows: essential };
  } };
  const { matches } = await searchLegalCorpus(client,
    'Si un abogado o notario en ejercicio individual interviene en la compraventa de un inmueble, ¿quién lo supervisa, debe nombrar un oficial de cumplimiento y cuándo reporta a la UIF?');
  assert.deepEqual(matches.slice(0, 4).map(row => row.id), essential.map(row => row.id));
  assert.equal(new Set(matches.map(row => row.id)).size, matches.length);
  assert.ok(matches.length <= 8);
});

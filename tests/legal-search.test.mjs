import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLegalSearch, searchLegalCorpus, splitLegalQuestion } from '../scripts/busqueda-juridica.mjs';
test('finds references inside complete Spanish questions and preserves letter suffixes', () => {
  for (const [query, expected] of [
    ['¿Qué establece el artículo 198 sobre el aguinaldo?', ['198']],
    ['Explícame el art. 308-A por favor', ['308-A']],
    ['¿Qué dicen el artículo 198 y el artículo 200?', ['198', '200']],
    ['art.198', ['198']],
    ['Artículos 161, 168 y 169', ['161', '168', '169']],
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
      if (_sql.includes('CROSS JOIN LATERAL')) return { rows: [] };
      assert.equal(calls, 2);
      assert.deepEqual(JSON.parse(params[0]), linked.map(({ version, articulo, parte }) => ({ version, articulo, parte })));
      return { rows: linked };
    } };
    const result = await searchLegalCorpus(client, question, null, [question]);
    assert.equal(calls, linked.length ? 3 : 1);
    return result.matches;
  };

  const border = await query([article27, seed('40'), unrelated], [article43], '¿Qué pena enfrenta un viajero que omite declarar efectivo en aduanas?');
  assert.deepEqual(border.map(row => row.id), [article43.id, article27.id, '2-40', unrelated.id]);
  const closure = await query([seed('15'), article18], [article32], '¿Qué infracción comete un banco si cierra una cuenta antes del plazo?');
  assert.deepEqual(closure.find(row => row.articulo === '32')?.paginas_pdf, [24]);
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
    if (_sql.includes('CROSS JOIN LATERAL')) return { rows: [] };
    const requested = JSON.parse(params[0]).map(row => `${row.articulo}-${row.parte}`);
    assert.deepEqual(new Set(requested), new Set(essential.map(row => row.id)));
    return { rows: essential };
  } };
  const question = 'Si un abogado o notario en ejercicio individual interviene en la compraventa de un inmueble, ¿quién lo supervisa, debe nombrar un oficial de cumplimiento y cuándo reporta a la UIF?';
  const { matches } = await searchLegalCorpus(client, question, null, [question]);
  assert.deepEqual(matches.slice(0, 4).map(row => row.id), essential.map(row => row.id));
  assert.equal(new Set(matches.map(row => row.id)).size, matches.length);
  assert.ok(matches.length <= 16);
});


test('searches questions independently and keeps evidence from different laws and article parts', async () => {
  const question = '¿Qué dice el artículo 161 del Código de Trabajo y qué dice el artículo 43 del Decreto 426?';
  assert.equal(splitLegalQuestion(question).length, 2);
  const labor = { id: 'a', articulo: '161', parte: 1, version: '1', documento_id: 'codigo-trabajo' };
  const decree = { id: 'b', articulo: '43', parte: 1, version: '2', documento_id: 'lavado-de-activos-decreto-426' };
  const calls = [];
  const client = { async query(sql, params) {
    if (sql.includes('CROSS JOIN LATERAL') || !sql.includes('WITH versiones AS')) return { rows: [] };
    calls.push(params[2]);
    if (params[2].length === 2) return { rows: [labor, decree] };
    if (params[2][0] === labor.documento_id) return { rows: [labor] };
    return { rows: [decree] };
  } };
  const result = await searchLegalCorpus(client, question);
  assert.deepEqual(calls, [['decreto:426', 'codigo-trabajo'], ['codigo-trabajo'], ['decreto:426']]);
  assert.deepEqual(result.matches, [labor, decree]);
  assert.deepEqual(result.missingReferences, []);
});


test('PEP queries reserve both parts of the status and service-denial provisions', async () => {
  const document = { version: '2', documento_id: 'lavado-de-activos-decreto-426' };
  const fragment = (articulo, parte) => ({ ...document, id: `${articulo}-${parte}`, articulo, parte });
  const base = [fragment('15', 2), fragment('10', 2), fragment('19', 2)];
  const required = [fragment('19', 1), fragment('19', 2), fragment('10', 1), fragment('10', 2)];
  const client = { async query(sql, params) {
    if (sql.includes('WITH versiones AS')) return { rows: base };
    if (sql.includes('CROSS JOIN LATERAL')) return { rows: [] };
    const requested = JSON.parse(params[0]).map(({ articulo, parte }) => `${articulo}-${parte}`);
    assert.deepEqual(requested, required.map(row => row.id));
    return { rows: required };
  } };
  const question = 'Si un exministro dejó su cargo hace tres años, ¿sigue sujeto al régimen PEP, qué diligencia procede y puede el banco negar el servicio por noticias?';
  assert.equal(splitLegalQuestion(question).length, 3);
  const { matches } = await searchLegalCorpus(client, question);
  assert.deepEqual(matches.slice(0, 4).map(row => row.id), required.map(row => row.id));
});


test('keeps a long PEP query and treats citation directions as formatting', () => {
  const question = 'Si un exministro de Estado dejó su cargo hace tres años y su hermano solicita abrir una cuenta bancaria, pero durante la debida diligencia el banco encuentra noticias periodísticas que lo vinculan con investigaciones patrimoniales, ¿sigue aplicándose el régimen de Persona Expuesta Políticamente (PEP) al exfuncionario y a su hermano, qué tipo de debida diligencia exige la ley y puede el banco negar automáticamente el servicio basándose únicamente en esas noticias?';
  for (const ending of ['Fundamenta con los artículos exactos.', 'Fundamenta con los artículos exa']) {
    const complete = question + ' ' + ending;
    assert.equal(splitLegalQuestion(complete).length, 3);
    assert.ok(splitLegalQuestion(complete).every(topic => !topic.includes('Fundamenta')));
    assert.ok(parseLegalSearch(complete).terms.includes('noticias'));
  }
  assert.deepEqual(splitLegalQuestion('¿Cuándo se paga? Cita los artículos exactos.'), ['Cuándo se paga']);
  assert.ok(splitLegalQuestion('¿Cuándo se paga? Cita el artículo 198.').some(topic => topic.includes('198')));
});


test('preserves the applicable retention, confidentiality, infractions and criminal provisions', async () => {
  const question = 'Si el empleado de un banco avisa a un cliente que la UIF solicitó información sobre sus cuentas, y además el banco elimina registros de transacciones de hace 8 años: ¿por cuánto tiempo debe conservar registros, qué infracción administrativa comete y qué pena de prisión enfrenta el empleado? Fundamenta con artículos exactos.';
  assert.equal(splitLegalQuestion(question).length, 3);
  const fragment = (articulo, parte) => ({
    version: '2', documento_id: 'lavado-de-activos-decreto-426', id: `${articulo}-${parte}`, articulo, parte,
  });
  const baseline = [fragment('15', 2), fragment('42', 1), fragment('40', 1)];
  const expected = [
    fragment('26', 1), fragment('26', 2), fragment('32', 2), fragment('28', 1),
    fragment('32', 1), fragment('44', 1), fragment('44', 2),
  ];
  const client = { async query(sql, params) {
    if (sql.includes('WITH versiones AS')) return { rows: baseline };
    if (sql.includes('CROSS JOIN LATERAL')) return { rows: [] };
    assert.deepEqual(JSON.parse(params[0]).map(({articulo, parte}) => `${articulo}-${parte}`), expected.map(row => row.id));
    return { rows: expected };
  } };
  const { matches } = await searchLegalCorpus(client, question);
  assert.deepEqual(matches.slice(0, expected.length).map(row => row.id), expected.map(row => row.id));
});

test('includes registration and the officer exception when a professional describes their activities without a job title', async () => {
  const version = '2';
  const fragment = (articulo, parte) => ({
    version, documento_id: 'lavado-de-activos-decreto-426', id: `${articulo}-${parte}`, articulo, parte,
  });
  const baseline = [fragment('22', 1), fragment('9', 2), fragment('15', 1)];
  const expected = [fragment('7', 3), fragment('22', 1), fragment('9', 1), fragment('12', 2), fragment('24', 1)];
  const client = { async query(sql, params) {
    if (sql.includes('WITH versiones AS')) return { rows: baseline };
    if (sql.includes('CROSS JOIN LATERAL')) return { rows: [] };
    assert.deepEqual(JSON.parse(params[0]).map(({articulo, parte}) => `${articulo}-${parte}`), expected.map(row => row.id));
    return { rows: expected };
  } };
  const question = 'Fíjate que voy a empezar a llevar compraventas de inmuebles y creación de sociedades para clientes en mi despacho. ¿Me toca inscribirme en la UIF y nombrar oficial de cumplimiento, o por trabajar solo como persona natural no aplica?';
  assert.equal(splitLegalQuestion(question).length, 2);
  const { matches } = await searchLegalCorpus(client, question);
  assert.deepEqual(matches.slice(0, expected.length).map(row => row.id), expected.map(row => row.id));
});

test('prioritizes the professional scope and separate duties for a law firm forming a company', async()=>{
 const question='Mira este caso que nos llegó al bufete: una sociedad extranjera quiere que le constituyamos una filial aquí en El Salvador, pero tiene cuatro empresas encadenadas. ¿Cómo debemos determinar al beneficiario final, estamos obligados a rechazar la constitución de la sociedad y debemos reportar esto a la UIF sin avisarle al cliente? Fundamenta con los artículos.';
 assert.equal(splitLegalQuestion(question).length,3);
 const fragment=(articulo,parte)=>({version:'2',documento_id:'lavado-de-activos-decreto-426',id:`${articulo}-${parte}`,articulo,parte});
 const baseline=[fragment('20',1),fragment('15',1),fragment('10',1)];
 const client={async query(sql,params) {
   if(sql.includes('WITH versiones AS')) return {rows:baseline};
   if(sql.includes('CROSS JOIN LATERAL')) return {rows:[]};
   const requested=JSON.parse(params[0]);
   assert.ok(requested.some(row=>row.articulo==='7'&&row.parte===3));
   assert.ok(requested.some(row=>row.articulo==='24'));
   assert.ok(requested.some(row=>row.articulo==='28'));
   assert.ok(!requested.some(row=>row.articulo==='44'));
   return {rows:requested.map(row=>fragment(row.articulo,row.parte))};
 }};
 const result=await searchLegalCorpus(client,question);
 assert.equal(result.matches[0].id,'22-1'); // excepción vinculada al primer artículo de la búsqueda
 assert.ok(result.matches.slice(0,3).some(row=>row.id==='7-3'));
 assert.ok(result.matches.length<=16);
});

test('prioritizes the maternity protection and reports when the specific article is unavailable', async () => {
  const general = { id: 'ct-55', articulo: '55', parte: 1, version: '1', documento_id: 'codigo-trabajo' };
  const protection = { ...general, id: 'ct-113', articulo: '113' };
  const question = '¿Qué pasa si quieren despedir a una empleada embarazada y pagarle la indemnización?';
  for (const available of [true, false]) {
    const client = { async query(sql, params) {
      if (!sql.includes('WITH versiones')) return { rows: [] };
      return { rows: params[1].includes('113') ? (available ? [protection] : []) : [general] };
    } };
    const result = await searchLegalCorpus(client, question);
    assert.equal(result.missingProtection, !available);
    assert.equal(result.matches[0].articulo, available ? '113' : '55');
    assert.equal(result.missingReferences.includes('113'), !available);
  }
});

test('keeps the request for labor-law citations out of the answer sections', () => {
  const question = '¿La pueden despedir si le pagan su indemnización completa y prestaciones, o el despido no tiene efecto aunque le paguen todo?';
  assert.deepEqual(splitLegalQuestion(question + ' Fundamenta con los artículos del Código de Trabajo.'), [question.slice(1, -1)]);
  assert.equal(splitLegalQuestion('¿Cuándo se paga? Cita el artículo 198 del Código de Trabajo.').length, 2);
});

test('retrieves the labor provisions for employer substitution and the compensation ceiling', async () => {
  const fragment = articulo => ({ id: 'ct-' + articulo, articulo, parte: 1, version: '1', documento_id: 'codigo-trabajo' });
  const client = { async query(sql, params) {
    if (!sql.includes('WITH versiones')) return { rows: [] };
    return { rows: params[1].length ? params[1].map(fragment) : [fragment('337'), fragment('53')] };
  } };
  const result = await searchLegalCorpus(client, '¿Cómo afecta la sustitución patronal a la antigüedad y cuál es el tope salarial para calcular la indemnización?');
  assert.deepEqual(result.matches.slice(0, 2).map(row => row.articulo), ['6', '58']);
  const absences = await searchLegalCorpus(client, '¿Lo pueden despedir sin indemnización si faltó dos días seguidos?');
  assert.equal(absences.matches[0].articulo, '50');
});

test('separates vacation payout and retrieves the specific article in a mixed labor question', async () => {
  const question = '¿Puede el patrono aplicar ese descuento salarial, procede el despido por ausencias y conserva el trabajador el derecho al pago de vacaciones proporcionales?';
  assert.equal(splitLegalQuestion(question).length, 3);
  const fragment = articulo => ({ id: 'ct-' + articulo, articulo, parte: 1, version: '1', documento_id: 'codigo-trabajo' });
  const client = { async query(sql, params) {
    if (!sql.includes('WITH versiones')) return { rows: [] };
    return { rows: params[1].length ? params[1].map(fragment) : [fragment('55')] };
  } };
  const {matches} = await searchLegalCorpus(client, question);
  assert.deepEqual(matches.slice(0, 3).map(row => row.articulo), ['50', '30', '187']);
});

test('retrieves article 202 for aguinaldo after dismissal', async () => {
  const query = '¿Cómo calculo el salario y conserva el derecho al aguinaldo proporcional si fue despedido antes del 12 de diciembre?';
  const fragment = articulo => ({ id: 'ct-' + articulo, articulo, parte: 1, version: '1', documento_id: 'codigo-trabajo' });
  const client = { async query(sql, params) {
    if (!sql.includes('WITH versiones')) return { rows: [] };
    return { rows: params[1].length ? params[1].map(fragment) : [fragment('197')] };
  } };
  const { matches } = await searchLegalCorpus(client, query);
  assert.equal(matches[0].articulo, '202');
});

test('keeps agropecuary provisions out of industrial shifts and retrieves the general rules', async () => {
  const question = 'En una planta industrial se trabaja el domingo, día de descanso semanal, en turno nocturno y con horas extraordinarias.';
  const row = articulo => ({ id: 'ct-' + articulo, articulo, parte: 1, version: '1', documento_id: 'codigo-trabajo' });
  const client = { async query(sql, params) {
    if (!sql.includes('WITH versiones')) return { rows: [] };
    return { rows: (params[1].length ? params[1] : ['89', '90', '92']).map(row) };
  } };
  const { matches } = await searchLegalCorpus(client, question);
  assert.deepEqual(matches.map(row => row.articulo), ['161', '168', '169', '170', '175']);
});

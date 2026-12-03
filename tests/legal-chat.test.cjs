const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const directory=mkdtempSync(path.join(tmpdir(),'adaptia-legal-'));
execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'lib/legal-chat.ts','--outDir',directory,'--module','commonjs','--target','es2020','--skipLibCheck'],{cwd:path.resolve(__dirname,'..')});
const {canUseLegalChat,canGenerateLegalAnswer,readLegalQuestion,generateLegalAnswer,buildDocumentaryAnswer}=require(path.join(directory,'legal-chat.js'));
after(()=>rmSync(directory,{recursive:true,force:true}));
test('pilot is closed by default and pending documents need explicit test activation',()=>{
 assert.equal(canUseLegalChat('one@example.com',''),false);
 assert.equal(canUseLegalChat('ONE@example.com','one@example.com, two@example.com'),true);
 assert.equal(canUseLegalChat('someone@example.com','one@example.com'),false);
 assert.equal(canGenerateLegalAnswer(false,''),false);
 assert.equal(canGenerateLegalAnswer(false,'false'),false);
 assert.equal(canGenerateLegalAnswer(false,'true'),true);
});
test('request validation rejects oversized bodies and malformed questions',async()=>{
 const request=body=>new Request('https://adaptia.test/api/chat-juridico',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal(await readLegalQuestion(request({question:'aguinaldo'})),'aguinaldo');
 const longerQuestion = '¿Cómo se aplica la norma? '.repeat(25).trim() + ' Fundamenta con los artículos exactos.';
 assert.ok(longerQuestion.length > 500);
 assert.equal(await readLegalQuestion(request({question:longerQuestion})),longerQuestion);
 for(const question of ['', 'a', 'x'.repeat(2001),42,null]) assert.equal(await readLegalQuestion(request({question})),null);
 assert.equal(await readLegalQuestion(request({question:'valid',padding:'x'.repeat(17000)})),null);
});
const source={id:'ct:198:1',articulo:'198',parte:1,total_partes:1,texto:'Texto del compendio.',paginas_pdf:[46]};
const point = (overrides = {}) => ({
 numero:1, respuesta:'Según el artículo 198.', faltante:'',
 evidencia:['F1P1'], ...overrides,
});
const response=(answer,status='completed')=>new Response(JSON.stringify({status,output:[{content:[{type:'output_text',text:JSON.stringify(answer)}]}]}));
test('provider uses server credentials, no stored response, bounded sources and legal notes',async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const result=await generateLegalAnswer('aguinaldo',[source],[{texto:'Nota legal'}],async(url,options)=>{
   assert.equal(url,'https://api.openai.com/v1/responses');
   const body=JSON.parse(options.body);assert.equal(body.store,false);
   assert(body.instructions.includes('pendiente de verificar'));
   assert(body.instructions.includes('Los artículos recuperados en esta consulta no contienen ese dato específico'));
   assert(body.instructions.includes('prioriza la disposición que describe los hechos concretos'));
   assert(body.input.includes('Nota legal'));
   assert.deepEqual(body.text.format.schema.properties.puntos.items.properties.evidencia.items.enum,['F1P1']);
   assert.equal(JSON.parse(body.input).pasajes[0].texto, source.texto);
   return response({puntos:[point()]});
  });
  assert.deepEqual(result.sources,[{...source,extracts:[source.texto]}]);
  await assert.rejects(generateLegalAnswer('Consulta',[source],[],async()=>response({
   puntos:[point({respuesta:'El artículo 22 (no aportado) es inferible.'})],
  })), {code:'citations'});
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});
test('fabricated citations, unsupported complete answers, truncated responses and provider failures are rejected',async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  for(const value of [
   {puntos:[point({evidencia:['unknown']})]},
   {puntos:[point({evidencia:['F1P99']})]},
   {puntos:[point({evidencia:[]})]},
   {puntos:[point({respuesta:'Según los artículos 198 y 199.'})]},
  ]) {
   await assert.rejects(generateLegalAnswer('consulta',[source],[],async()=>response(value)));
  }
  await assert.rejects(generateLegalAnswer('consulta',[source],[],async()=>response({},'incomplete')));
  await assert.rejects(generateLegalAnswer('consulta',[source],[],async()=>new Response('',{status:429})));
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});
test('surfaces missing and explicitly unresolved parts of a compound query',async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const topics=['Aguinaldo','Horas extras','Vacaciones','Descanso semanal'];
  const result=await generateLegalAnswer('Consulta compuesta',[source],[],async(_url,options)=>{
   const {apartados}=JSON.parse(JSON.parse(options.body).input);
   assert.deepEqual(apartados,topics.map((consulta,i)=>({numero:i+1,consulta})));
   return response({puntos:[point({numero:3,respuesta:'',evidencia:[],faltante:'Falta el artículo sobre vacaciones.'}),point(),point({numero:4,respuesta:'Según el artículo 99.'})]});
  },[],{topics});
  assert.equal(result.insufficient,true);
  assert.match(result.answer,/2\. Pago de horas extraordinarias\nEste apartado quedó sin resolver/);
  assert.match(result.answer,/3\. Vacaciones\nPendiente de confirmar/);
  assert.match(result.answer,/4\. Descanso semanal\nQuedó pendiente/);
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});
test('provider failures return actionable diagnostics without echoing credentials or raw messages',async()=>{
 const {legalProviderNotice}=require(path.join(directory,'legal-chat.js'));
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-secret-placeholder';
 try {
  for(const [status,code,expected] of [[401,'invalid_api_key','auth'],[429,'insufficient_quota','quota'],[429,'rate_limit_exceeded','rate-limit'],[403,'permission_denied','access'],[404,'model_not_found','model'],[400,'invalid_json_schema','request'],[503,'server_error','unavailable']]) {
   let caught;
   try {await generateLegalAnswer('consulta',[source],[],async()=>new Response(JSON.stringify({error:{code,message:'unit-test-secret-placeholder private error text'}}),{status}));}catch(e){caught=e;}
   const diagnostic=legalProviderNotice(caught);
   assert.equal(diagnostic.code,expected);
   assert(!JSON.stringify(diagnostic).includes('unit-test-secret-placeholder'));
   assert(!JSON.stringify(diagnostic).includes('private error text'));
  }
  for(const [error,expected] of [[new TypeError('network info'),'network'],[new DOMException('timeout info','TimeoutError'),'timeout']]){
   let caught;try{await generateLegalAnswer('consulta',[source],[],async()=>{throw error;});}catch(e){caught=e;}
   assert.equal(legalProviderNotice(caught).code,expected);
  }
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});


test('selects an original passage even when the source PDF wraps lines', async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const wrapped={...source,texto:'Encabezado.\n\nLa debida diligencia se aplica a\nclientes de riesgo alto.'};
  const result=await generateLegalAnswer('¿Cuándo se aplica la debida diligencia?',[wrapped],[],async(_url,options)=>{
   const input=JSON.parse(JSON.parse(options.body).input);
   assert.deepEqual(input.pasajes.map(p=>p.id),['F1P1','F1P2']);
   return response({puntos:[point({evidencia:['F1P2']})]});
  });
  assert.deepEqual(result.sources[0].extracts,['La debida diligencia se aplica a clientes de riesgo alto.']);
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});

test('documentary fallback shows original passages by topic and flags unmatched topics',()=>{
 const matches=[{...source,texto:'La solicitud de vacaciones debe registrarse.'},
   {...source,id:'otro',articulo:'25',texto:'El pago del aguinaldo se efectuará en diciembre.'}];
 const result=buildDocumentaryAnswer(['¿Cuándo se paga el aguinaldo?','¿Hay un régimen marítimo?'],matches);
 assert.match(result.answer,/«El pago del aguinaldo se efectuará en diciembre\.»/);
 assert.match(result.answer,/No encontré un pasaje claramente relacionado/);
 assert.deepEqual(result.sources.find(entry=>entry.id==='otro').extracts,[matches[1].texto]);
});


test('renders short public headings and groups references without showing internal passage IDs', async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const sources=[{...source,titulo:'Código de Trabajo'},{...source,id:'otra-parte',titulo:'Código de Trabajo',parte:2,paginas_pdf:[47]}];
  const topics=['¿Qué dice el artículo 198 en esta situación que requiere revisar el caso entero?','¿Qué queda por confirmar?'];
  const result=await generateLegalAnswer('Consulta extensa',sources,[],async()=>response({puntos:[
   point({titulo:'Plazo (F1P1)',respuesta:'Según el artículo 198 (F1P1, F2P1).',evidencia:['F1P1','F2P1']}),
   point({numero:2,titulo:'Datos pendientes',respuesta:'',evidencia:[],faltante:'Falta la fecha [F2P1].'}),
  ]}),[],{topics});
  assert.doesNotMatch(result.answer,/F\d+P\d+/u);
  assert.doesNotMatch(result.answer,/situación que requiere revisar/u);
  assert.match(result.answer,/1\. Plazo/);
  assert.match(result.answer,/Código de Trabajo, art\. 198 \(pp\. 46, 47\)/);
  assert.match(result.answer,/2\. Datos pendientes/);
  assert.match(result.answer,/Falta la fecha\./);
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});

test('shows documentary evidence for a rejected point without discarding a supported point',async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const recordSources=[
   {...source,id:'art26p1',articulo:'26',parte:1,total_partes:2,paginas_pdf:[20],texto:'Art. 26.- Los sujetos obligados deben mantener por un período no menor de quince años los registros necesarios sobre transacciones.'},
   {...source,id:'art26p2',articulo:'26',parte:2,total_partes:2,paginas_pdf:[21],texto:'para reconstruir cada transacción.\n\nLos datos de identificación del cliente y archivos de cuentas también deberán conservarse por el plazo mencionado en el inciso anterior, contado a partir de la terminación de la relación comercial o cierre de cuentas.'},
  ];
  const topics=['¿Cuál es la regla del aguinaldo?','¿Por cuántos años debe conservarse su expediente tras cerrar la cuenta?'];
  const result=await generateLegalAnswer('Consulta compuesta',[source,...recordSources],[],async()=>response({
   puntos:[point(),point({numero:2,respuesta:'El artículo 999 lo regula.',evidencia:['F3P2']})],
  }),[],{topics});
  assert.equal(result.insufficient,true);
  assert.match(result.answer,/Según el artículo 198/);
  assert.doesNotMatch(result.answer,/999/);
  assert.match(result.answer,/Ver fuentes/);
  assert.doesNotMatch(result.answer,/período no menor de quince años/);
  assert.match(result.sources.flatMap(source=>source.extracts??[]).join(" "),/cierre de cuentas/);
  assert.ok(recordSources.every(record=>result.sources.some(cited=>cited.id===record.id)));
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});

test('cleans citation ranges and replaces generic section titles while preserving legal references',async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const topics=['Determinar el alcance del servicio solicitado','¿Debemos reportar a la UIF sin avisar al cliente?'];
  const result=await generateLegalAnswer('Consulta compuesta',[source],[],async()=>response({puntos:[
   point({titulo:'Alcance',respuesta:'Según el artículo 198 (fragmentos F1P1 a F1P3). Véanse los requisitos (incisos c y d de F1P1).'}),
   point({numero:2,titulo:'Apartado',respuesta:'Aplica la regla citada (F1P1 a F1P3, ).'}),
  ]}),[],{topics});
  assert.match(result.answer,/artículo 198\. Véanse los requisitos \(incisos c y d\)\./);
  assert.match(result.answer,/2\. Reporte a la UIF y confidencialidad/);
  assert.doesNotMatch(result.answer,/F\d+P\d+|fragmentos a|\(\s*a,|2\. Apartado/);
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});

test('blocks a vacation payout claim supported only by unrelated dismissal or wage articles',async()=>{
 const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='unit-test-placeholder';
 try {
  const wages={...source,articulo:'30',titulo:'Código de Trabajo'};
  const dismissal={...source,id:'ct:50:1',articulo:'50',titulo:'Código de Trabajo'};
  const topics=['¿Puede el patrono aplicar ese descuento salarial?', '¿Conserva el trabajador el derecho al pago de vacaciones proporcionales tras este despido?'];
  const result=await generateLegalAnswer(topics.join(' '),[wages,dismissal],[],async()=>response({puntos:[
   point({respuesta:'Aplica el artículo 30.',evidencia:['F1P1']}),
   point({numero:2,respuesta:'Siempre se deben pagar las vacaciones proporcionales.',evidencia:['F2P1']}),
  ]}),[],{topics});
  assert.match(result.answer,/Aplica el artículo 30/);
  assert.doesNotMatch(result.answer,/Siempre se deben pagar/);
  assert.equal(result.insufficient,true);
 } finally {if(previous===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;}
});

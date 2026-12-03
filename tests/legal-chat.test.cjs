const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const directory=mkdtempSync(path.join(tmpdir(),'adaptia-legal-'));
execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'lib/legal-chat.ts','--outDir',directory,'--module','commonjs','--target','es2020','--skipLibCheck'],{cwd:path.resolve(__dirname,'..')});
const {canUseLegalChat,canGenerateLegalAnswer,readLegalQuestion,generateLegalAnswer}=require(path.join(directory,'legal-chat.js'));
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
 for(const question of ['', 'a', 'x'.repeat(501),42,null]) assert.equal(await readLegalQuestion(request({question})),null);
 assert.equal(await readLegalQuestion(request({question:'valid',padding:'x'.repeat(5000)})),null);
});
const source={id:'ct:198:1',articulo:'198',parte:1,total_partes:1,texto:'Texto del compendio.',paginas_pdf:[46]};
const point = (overrides = {}) => ({
 numero:1, respuesta:'Según el artículo 198.', faltante:'',
 evidencia:[{fuente:source.id,cita:source.texto}], ...overrides,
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
   assert.deepEqual(body.text.format.schema.properties.puntos.items.properties.evidencia.items.properties.fuente.enum,[source.id]);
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
   {puntos:[point({evidencia:[{fuente:'unknown',cita:source.texto}]})]},
   {puntos:[point({evidencia:[{fuente:source.id,cita:'Esta cita fue inventada.'}]})]},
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
  assert.match(result.answer,/2\. Horas extras\nEste apartado quedó sin resolver/);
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

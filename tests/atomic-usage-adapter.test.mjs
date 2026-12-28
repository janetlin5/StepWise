import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const exports={};
const safety={};
new Function('exports',ts.transpileModule(fs.readFileSync('src/lib/studentSafety.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(safety);
const moderation={};
new Function('exports','require',ts.transpileModule(fs.readFileSync('src/lib/studentModeration.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(moderation,id=>id==='./studentSafety'?safety:require(id));
const js=ts.transpileModule(fs.readFileSync('src/lib/atomicUsage.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
new Function('exports','require',js)(exports,id=>id==='server-only'?{}:id==='./usageLimits'?{}:id==='./studentModeration'?moderation:require(id));
const {beginUsageScope,readPricingPolicy}=exports;
const rate={maxInputTokens:1000,inputMicrousdPerMillion:1000000,cachedInputMicrousdPerMillion:500000,outputMicrousdPerMillion:2000000,responseModels:['mock-1']};
const policy={version:'test-v1',approvalHash:"\\xabababababababababababababababababababababababababababababababab",models:{mock:rate}};
const response={model:'mock-1',usage:{prompt_tokens:100,completion_tokens:10,prompt_tokens_details:{cached_tokens:20}}};
const props={model:'mock',max_completion_tokens:100};
function harness(overrides={}) {
 const actions=[];
 const rpc=async args=>{
   actions.push(args);
   return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:overrides[args.p_action]??({reserve:'reserved',dispatch:'authorized',record:'recorded',complete:'completed',release:'released',uncertain:'uncertain'})[args.p_action]};
 };
 return {actions,start:()=>beginUsageScope({rpc,policy,maxCalls:2,maxOutputTokens:100})};
}
test('missing or invalid pricing fails closed; only explicit response models are accepted',()=>{
 assert.throws(()=>readPricingPolicy(undefined,['mock']));
 assert.throws(()=>readPricingPolicy(JSON.stringify(policy),['unapproved']));
 assert.equal(readPricingPolicy(JSON.stringify(policy),['mock']).version,'test-v1');
});
test('reserve precedes provider; charge measured totals once across multiple calls',async()=>{
 const h=harness(),scope=await h.start();
 assert.equal(scope.estimate,2400);
 const call=async(params,opts)=>{assert.equal(h.actions.at(-1).p_action,'dispatch');assert.equal(params.store,false);assert.equal(opts.maxRetries,0);assert.equal(opts.timeout,45000);assert.equal(opts.headers['X-Client-Request-Id'],'11111111-1111-4111-8111-111111111111');return response;};
 await scope.call(call,{...props,store:true});
 await scope.call(call,props);
 await scope.finish();await scope.finish();
 assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','record','dispatch','record','complete']);
 assert.deepEqual(h.actions.at(-1),{p_action:'complete',p_actual:220,p_input_tokens:200,p_output_tokens:20});
});
test('quota, budget and replay denials do not create a scope',async()=>{
 for(const decision of ['quota_exceeded','budget_unavailable','budget_exceeded','conflict','replay']) {
  const h=harness({reserve:decision});
  await assert.rejects(h.start());
  assert.deepEqual(h.actions.map(a=>a.p_action),['reserve']);
 }
});
test('failed dispatch cannot invoke the provider',async()=>{
 const h=harness({dispatch:'replay'}),scope=await h.start();
 let calls=0;await assert.rejects(scope.call(async()=>{calls++;return response},props));
 await scope.finish();assert.equal(calls,0);
 assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch']);
});
test('unused reservation is released, not consumed',async()=>{
 const h=harness(),scope=await h.start();await scope.finish();
 assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','release']);
});
test('timeouts and missing usage retain budget for reconciliation and block subcalls',async()=>{
 for(const provider of [async()=>{throw Error('timeout')},async()=>({model:'mock-1'})]) {
  const h=harness(),scope=await h.start();
  await assert.rejects(scope.call(provider,props));
  await assert.rejects(scope.call(async()=>response,props));
  await assert.rejects(scope.finish());
  assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','uncertain']);
 }
});
test('stream settles using the final usage chunk, and explicitly asks for usage',async()=>{
 const h=harness(),scope=await h.start();
 const provider=async params=>{assert.equal(params.store,false);assert.deepEqual(params.stream_options,{include_usage:true});return (async function*(){yield {choices:[{delta:{content:'x'}}]};yield {...response,choices:[]}})()};
 const stream=await scope.call(provider,{...props,stream:true,store:true});
 for await(const chunk of stream) { assert.ok(chunk); }
 await scope.finish();
 assert.deepEqual(h.actions.at(-1),{p_action:'complete',p_actual:110,p_input_tokens:100,p_output_tokens:10});
});
test('stream canceled before usage chunk remains uncertain',async()=>{
 const h=harness(),scope=await h.start();
 const stream=await scope.call(async()=> (async function*(){yield {choices:[]};yield {...response,choices:[]}})(),{...props,stream:true});
 for await(const chunk of stream) { break; }
 await assert.rejects(scope.finish());
 assert.equal(h.actions.at(-1).p_action,'uncertain');
});
test('meter rejects unapproved models, output limits and exhausted subcall ceiling',async()=>{
 const h=harness(),scope=await h.start();let called=0;
 const provider=async()=>{called++;return response};
 await assert.rejects(scope.call(provider,{...props,model:'unapproved'}));
 await assert.rejects(scope.call(provider,{...props,max_completion_tokens:101}));
 await assert.rejects(scope.call(provider,{...props,n:2}));
 await assert.rejects(scope.call(provider,{...props,messages:[{content:'x'.repeat(5_000_001)}]}),e=>e.status===413);
 assert.equal(called,0);
 await scope.call(provider,props);await scope.call(provider,props);
 await assert.rejects(scope.call(provider,props));await scope.finish();
 assert.equal(called,2);
});
test('billable routes are wired to atomic meter, not legacy check/insert',()=>{
 for(const name of ['demo-help','analyze-homework']){
  const route=fs.readFileSync(`src/app/api/${name}/route.ts`,'utf8');
  assert.match(route,/prepareAtomicUsage\(/);assert.match(route,/usageScope\.meter\(/);
  assert.doesNotMatch(route,/checkUsageLimit|recordUsageEvent/);
  assert.match(route,/if \(!accessToken \|\| !user \|\| user.is_anonymous\)/);
  assert.doesNotMatch(route,/prepareAnonymousUsage\(|trialIdentity\(/);
  assert.ok(route.indexOf('await getTutorEligibility(accessToken)')<route.indexOf('await prepareAtomicUsage('));
  assert.doesNotMatch(route,/checkAnonymousDemoUsage/);
 }
 const browser=fs.readFileSync('src/app/demo/page.tsx','utf8');
 assert.equal((browser.match(/"Idempotency-Key": requestId/g)||[]).length,2);
});

test('dispatch denied by an intervening budget overage releases unused reservation',async()=>{
 const h=harness({dispatch:'budget_exceeded'}),scope=await h.start();
 await assert.rejects(scope.call(async()=>{throw Error('should not dispatch')},props));
 await scope.finish();
 assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','release']);
});

test('provider initialization stays within metered routes and approved helper inventory',()=>{
 const providerSites=new Set(['src/app/api/demo-help/route.ts','src/app/api/analyze-homework/route.ts','src/lib/equationGrading.ts','src/lib/coordinateGrading.ts']);
 function walk(dir){
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
   const path=dir+'/'+e.name;
   if(e.isDirectory())walk(path);
   else if(/\.(ts|tsx|js|jsx|mjs)$/.test(path)){
    const source=fs.readFileSync(path,'utf8');
    if(/\bnew\s+OpenAI\s*\(|\.chat\.completions\.create\s*\(/.test(source))assert.ok(providerSites.has(path),'unreviewed provider call: '+path);
   }
  }
 }
 walk('src');
});

test('policy approval binds exact config content and rejects empty or duplicate response model sets',()=>{
 const raw=JSON.stringify(policy);
 assert.notEqual(readPricingPolicy(raw,['mock']).approvalHash,readPricingPolicy(raw+' ',['mock']).approvalHash);
 assert.throws(()=>readPricingPolicy(raw,[]));
 assert.throws(()=>readPricingPolicy(JSON.stringify({...policy,models:{mock:{...rate,responseModels:['mock-1','mock-1']}}}),['mock']));
});
test('kill switch between calls prevents further provider work and settles already measured usage',async()=>{
 const actions=[];
 const scope=await beginUsageScope({policy,maxCalls:2,maxOutputTokens:100,rpc:async a=>{
   actions.push(a);
   return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:a.p_action==='reserve'?'reserved':a.p_action==='dispatch'?(a.p_ordinal===1?'authorized':'disabled'):a.p_action==='record'?'recorded':'completed'};
 }});
 let providerCalls=0;
 const provider=async()=>{providerCalls++;return response;};
 await scope.call(provider,props);
 await assert.rejects(scope.call(provider,props),e=>e.status===503);
 await scope.finish();
 assert.equal(providerCalls,1);
 assert.deepEqual(actions.map(a=>a.p_action),['reserve','dispatch','record','dispatch','complete']);
 assert.equal(actions[1].p_estimate,1200);
 assert.equal(actions[1].p_policy_sha256,policy.approvalHash);
 assert.equal(actions[4].p_actual,110);
});
test('disabled gate and unapproved config release before provider; unknown dispatch outcomes remain held',async()=>{
 for(const decision of ['disabled','policy_unavailable','limit_exceeded']){
   const h=harness({dispatch:decision});const scope=await h.start();
   await assert.rejects(scope.call(async()=>{throw Error('provider invoked')},props));await scope.finish();
   assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','release']);
 }
 const actions=[];const scope=await beginUsageScope({policy,maxCalls:2,maxOutputTokens:100,rpc:async a=>{
   actions.push(a.p_action);if(a.p_action==='dispatch')throw Error('transport failure');
   return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:a.p_action==='reserve'?'reserved':'uncertain'};
 }});
 let calls=0;await assert.rejects(scope.call(async()=>{calls++;return response},props));await assert.rejects(scope.finish());
 assert.equal(calls,0);assert.deepEqual(actions,['reserve','dispatch','uncertain']);
});
test('measured model context overrun is reconciled and blocks subsequent calls',async()=>{
 const h=harness(),scope=await h.start();let calls=0;
 const provider=async()=>{calls++;return {model:'mock-1',usage:{prompt_tokens:1001,completion_tokens:10}};};
 await scope.call(provider,props);await assert.rejects(scope.call(provider,props));await scope.finish();
 assert.equal(calls,1);assert.equal(h.actions.at(-1).p_actual,1021);
});

test('hash emitted by real parser is accepted, invalid encoding fails before reservation',async()=>{
 const approved=readPricingPolicy(JSON.stringify({version:policy.version,models:policy.models}),['mock']);
 const actions=[];
 const scope=await beginUsageScope({policy:approved,maxCalls:1,maxOutputTokens:100,rpc:async a=>{actions.push(a);return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:a.p_action==='reserve'?'reserved':'released'};}});
 await scope.finish();
 assert.deepEqual(actions.map(a=>a.p_action),['reserve','release']);
 for(const approvalHash of ['', 'x'+'ab'.repeat(32), 'ab'.repeat(32)]){
  await assert.rejects(beginUsageScope({policy:{...approved,approvalHash},maxCalls:1,maxOutputTokens:100,rpc:async()=>{throw Error('must not reserve')}}),e=>e.status===503);
 }
});

test('durable measured receipt precedes provider result and exact aggregate settlement',async()=>{
 const h=harness(),scope=await h.start();
 const result=await scope.call(async()=>({...response,id:'chatcmpl-fixture'}),props);
 assert.equal(result.id,'chatcmpl-fixture');
 assert.deepEqual(h.actions.at(-1),{p_execution_id:h.actions[1].p_execution_id,p_client_request_id:'11111111-1111-4111-8111-111111111111',p_provider_request_id:null,p_action:'record',p_ordinal:1,p_actual:110,p_input_tokens:100,p_cached_tokens:20,p_output_tokens:10,p_response_model:'mock-1',p_provider_response_id:'chatcmpl-fixture'});
 await scope.finish();
 assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','record','complete']);
});
test('receipt persistence failure blocks retry and holds the request',async()=>{
 const actions=[];let calls=0;
 const scope=await beginUsageScope({policy,maxCalls:2,maxOutputTokens:100,rpc:async a=>{
  actions.push(a.p_action);
  if(a.p_action==='record')throw Error('receipt transport lost');
  return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:{reserve:'reserved',dispatch:'authorized',uncertain:'uncertain'}[a.p_action]};
 }});
 const provider=async()=>{calls++;return response};
 await assert.rejects(scope.call(provider,props));await assert.rejects(scope.call(provider,props));await assert.rejects(scope.finish());
 assert.equal(calls,1);assert.deepEqual(actions,['reserve','dispatch','record','uncertain']);
});

test('missing correlation fails closed and preserves ambiguous dispatch',async()=>{
 const actions=[];const scope=await beginUsageScope({policy,maxCalls:1,maxOutputTokens:100,rpc:async a=>{actions.push(a.p_action);return {decision:{reserve:'reserved',dispatch:'authorized',uncertain:'uncertain'}[a.p_action]};}});
 let calls=0;await assert.rejects(scope.call(async()=>{calls++;return response},props));await assert.rejects(scope.finish());assert.equal(calls,0);assert.deepEqual(actions,['reserve','dispatch','uncertain']);
});
test('captures distinct provider request and response identifiers from SDK HTTP metadata',async()=>{
 const h=harness(),scope=await h.start();const completion={...response,id:'chatcmpl-fixture'};
 const provider=()=>Object.assign(Promise.resolve(completion),{withResponse:async()=>({data:completion,request_id:'req_fixture'})});
 await scope.call(provider,props);await scope.finish();assert.equal(h.actions[2].p_provider_request_id,'req_fixture');assert.equal(h.actions[2].p_provider_response_id,'chatcmpl-fixture');assert.equal(h.actions[1].p_execution_id,h.actions[2].p_execution_id);
});

test('registered concurrency rejection returns 429, never invokes provider, releases unused reservation once',async()=>{
 const h=harness({dispatch:'concurrency_limited'}),scope=await h.start();
 let called=0;
 await assert.rejects(scope.call(async()=>{called++;return response},props),e=>e.status===429);
 await scope.finish();await scope.finish();
 assert.equal(called,0);
 assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','release']);
});

test('moderation rejection preserves reservation and measured settlement boundaries',async()=>{
 const categories=Object.fromEntries(["harassment","harassment/threatening","hate","hate/threatening","illicit","illicit/violent","self-harm","self-harm/instructions","self-harm/intent","sexual","sexual/minors","violence","violence/graphic"].map(key=>[key,false]));
 for(const rejectAt of [1,2]){
  const h=harness(),scope=await h.start();let moderationCalls=0,paidCalls=0;
  const client=scope.meter({moderations:{create:async (params,opts)=>{
   assert.equal(params.model,'omni-moderation-latest');assert.equal(opts.maxRetries,0);assert.equal(opts.timeout,10000);
   return {results:[{flagged:++moderationCalls===rejectAt,categories}]};
  }},chat:{completions:{create:async()=>{paidCalls++;return {...response,choices:[{finish_reason:'stop',message:{content:'Try dividing by 3.'}}]};}}}});
  await assert.rejects(client.chat.completions.create({...props,messages:[{role:'user',content:'Solve 3x=12'}]}),{status:422});
  await scope.finish();
  assert.equal(paidCalls,rejectAt-1);
  assert.deepEqual(h.actions.map(a=>a.p_action),rejectAt===1?['reserve','release']:['reserve','dispatch','record','complete']);
 }
});

test('local output policy blocks a non-toxic answer while settling the metered completion',async()=>{
 const categories=Object.fromEntries(["harassment","harassment/threatening","hate","hate/threatening","illicit","illicit/violent","self-harm","self-harm/instructions","self-harm/intent","sexual","sexual/minors","violence","violence/graphic"].map(key=>[key,false]));
 const h=harness(),scope=await h.start();let paid=0,checks=0;
 const client=scope.meter({moderations:{create:async()=>{checks++;return {results:[{flagged:false,categories}]};}},chat:{completions:{create:async params=>{paid++;assert.match(params.messages[0].content,/teen-tutor-v1/);return {...response,choices:[{finish_reason:'stop',message:{content:'Keep our chat a secret.'}}]};}}}});
 await assert.rejects(client.chat.completions.create({...props,messages:[{role:'user',content:'Solve 3x=12.'}]}),{status:422});
 await scope.finish();assert.equal(paid,1);assert.equal(checks,1);assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','record','complete']);
});

test('known eligibility denial releases unused reservations and settles earlier measured usage',async()=>{
 const h=harness({dispatch:'ineligible'}),scope=await h.start();
 let paid=0; await assert.rejects(scope.call(async()=>{paid++;return response},props),{status:403});
 await scope.finish();assert.equal(paid,0);assert.deepEqual(h.actions.map(a=>a.p_action),['reserve','dispatch','release']);
 let actions=[],ordinal=0;
 const active=await beginUsageScope({policy,maxCalls:2,maxOutputTokens:100,rpc:async p=>{
  actions.push(p.p_action);
  return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:p.p_action==='dispatch'?(++ordinal===1?'authorized':'ineligible'):({reserve:'reserved',record:'recorded',complete:'completed'})[p.p_action]};
 }});
 await active.call(async()=>{paid++;return response},props);
 await assert.rejects(active.call(async()=>{paid++;return response},props),{status:403});
 await active.finish();assert.equal(paid,1);assert.deepEqual(actions,['reserve','dispatch','record','dispatch','complete']);
});

test('fresh eligibility is required before both moderation calls, including after paid generation',async()=>{
 const categories=Object.fromEntries(['harassment','harassment/threatening','hate','hate/threatening','illicit','illicit/violent','self-harm','self-harm/instructions','self-harm/intent','sexual','sexual/minors','violence','violence/graphic'].map(k=>[k,false]));
 for(const denyAt of [1,2]){
  let checks=0,moderationCalls=0,paid=0,actions=[];
  const scope=await beginUsageScope({policy,maxCalls:2,maxOutputTokens:100,beforeModeration:async()=>{if(++checks===denyAt)throw Error('ineligible');},rpc:async p=>{
   actions.push(p.p_action);return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:({reserve:'reserved',dispatch:'authorized',record:'recorded',complete:'completed',release:'released'})[p.p_action]};
  }});
  const client=scope.meter({moderations:{create:async()=>{moderationCalls++;return {results:[{flagged:false,categories}]};}},chat:{completions:{create:async()=>{paid++;return {...response,choices:[{finish_reason:'stop',message:{content:'Divide both sides by 3.'}}]};}}}});
  await assert.rejects(client.chat.completions.create({...props,messages:[{role:'user',content:'Solve 3x=12'}]}),{status:503});
  await scope.finish();assert.equal(paid,denyAt-1);assert.equal(moderationCalls,denyAt-1);
  assert.deepEqual(actions,denyAt===1?['reserve','release']:['reserve','dispatch','record','complete']);
 }
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
const req=createRequire(import.meta.url);
function load(path,dep){
 const out={};
 new Function('exports','require',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(out,dep);
 return out;
}
const safety=load('src/lib/studentSafety.ts',req);
const moderation=load('src/lib/studentModeration.ts',id=>id==='./studentSafety'?safety:req(id));
const atomic=load('src/lib/atomicUsage.ts',id=>id==='server-only'||id==='./usageLimits'?{}:id==='./studentModeration'?moderation:req(id));
const guest=load('src/lib/anonymousUsage.ts',id=>id==='server-only'||id==='./usageLimits'?{}:id==='./atomicUsage'?atomic:req(id));
test('trusted edge only, signed identity, network pseudonymization, cookie forgery and expiry',()=>{
 const saved={...process.env};
 try{
  Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',STEPWISE_ANON_AI_ENABLED:'true',STEPWISE_USAGE_HMAC_KEY:Buffer.alloc(32,3).toString('base64url')});
  const request=(ip,cookie)=>new Request('https://example.com',{headers:{...(ip?{'x-vercel-forwarded-for':ip}:{}),...(cookie?{cookie}:{}),'x-forwarded-for':'203.0.113.4'}});
  assert.throws(()=>guest.trialIdentity(request('192.0.2.1')));
  process.env.VERCEL_ENV='production';
  assert.throws(()=>guest.trialIdentity(request(null)));
  assert.throws(()=>guest.trialIdentity(request('192.0.2.1,192.0.2.2')));
  const identity=guest.trialIdentity(request('192.0.2.1'));
  const cookies=[];
  identity.attach({cookies:{set:c=>cookies.push(c)}},2);
  assert.equal(cookies[0].httpOnly,true);
  assert.equal(cookies[0].secure,true);
  assert.equal(cookies[0].path,'/');
  const signed=cookies[0].name+'='+cookies[0].value;
  assert.equal(guest.trialIdentity(request('192.0.2.2',signed)).sessionId,identity.sessionId);
  assert.notEqual(guest.trialIdentity(request('192.0.2.1',signed.slice(0,-5)+'AAAAA')).sessionId,identity.sessionId);
  assert.equal(guest.trialIdentity(request('192.0.2.1')).networkDigest,identity.networkDigest);
  assert.notEqual(guest.trialIdentity(request('192.0.2.2')).networkDigest,identity.networkDigest);
  assert.equal(guest.networkPrefix('::ffff:192.0.2.1'),guest.networkPrefix('192.0.2.1'));
  assert.equal(guest.networkPrefix('2001:db8:1234:abcd::1'),guest.networkPrefix('2001:0db8:1234:abcd:ffff::2'));
  const savedNow=Date.now;try{Date.now=()=>savedNow()+31*86400000;assert.notEqual(guest.trialIdentity(request('192.0.2.1',signed)).sessionId,identity.sessionId);}finally{Date.now=savedNow;}
 }finally{for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
});
test('anonymous scope pins approved model and output ceiling, rejects network capacity before provider',async()=>{
 const rate={maxInputTokens:1000,inputMicrousdPerMillion:1000000,cachedInputMicrousdPerMillion:1000000,outputMicrousdPerMillion:1000000,responseModels:['mini-1']};
 const policy={version:'test',approvalHash:"\\xabababababababababababababababababababababababababababababababab",models:{mini:rate}};
 const actions=[];
 const scope=await atomic.beginUsageScope({policy,forcedModel:'mini',maxCalls:1,maxOutputTokens:500,rpc:async a=>{actions.push(a.p_action);return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:{reserve:'reserved',dispatch:'authorized',record:'recorded',complete:'completed'}[a.p_action],used:1};}});
 await scope.call(async p=>{assert.equal(p.model,'mini');assert.equal(p.max_completion_tokens,500);return {model:'mini-1',usage:{prompt_tokens:20,completion_tokens:10}};},{model:'expensive',max_completion_tokens:700});
 await scope.finish();
 assert.deepEqual(actions,['reserve','dispatch','record','complete']);
 assert.equal(scope.used,1);
 await assert.rejects(atomic.beginUsageScope({policy,maxCalls:1,maxOutputTokens:500,rpc:async()=>({client_request_id:'11111111-1111-4111-8111-111111111111',decision:'network_limited'})}),e=>e.status===503);
});

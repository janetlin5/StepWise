import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
function load(path, dependency = require) {
  const exports = {};
  const js = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  new Function('exports', 'require', js)(exports, dependency);
  return exports;
}
const g = load('src/lib/deploymentIsolation.ts');
const jwt = (ref, role) => ['e30', Buffer.from(JSON.stringify({ iss: 'supabase', ref, role })).toString('base64url'), 'fakeSignature'].join('.');
const staging = 'https://' + g.STAGING_REF + '.supabase.co';
const prod = 'https://' + g.PRODUCTION_REF + '.supabase.co';
const anon = jwt(g.STAGING_REF,'anon'), svc = jwt(g.STAGING_REF,'service_role');
test('deployment mode is explicit on Vercel and rejects missing/unknown hosted mode', () => {
  assert.equal(g.deploymentMode({VERCEL:'1',VERCEL_ENV:'preview'}),'preview');
  assert.equal(g.deploymentMode({VERCEL:'1',VERCEL_ENV:'production'}),'production');
  assert.equal(g.deploymentMode({}),'local');
  for (const env of [{VERCEL:'1'},{VERCEL_ENV:'unknown'}]) assert.throws(() => g.deploymentMode(env));
});
test('preview accepts only exact staging origin plus matching public/service keys', () => {
  assert.deepEqual(g.serverSupabaseConfig('preview',staging,anon,svc),{url:staging,anonKey:anon,serviceRoleKey:svc});
  for (const url of [prod, undefined, staging+'.evil.test',staging+'/rest/v1',staging+'?a=1',staging.replace('https','http'),staging+':444','https://user@'+g.STAGING_REF+'.supabase.co']) {
    assert.throws(() => g.publicSupabaseConfig('preview',url,anon), /isolation/);
  }
  for (const key of [undefined,'bad','sb_publishable_unknown',jwt(g.PRODUCTION_REF,'anon'),svc]) {
    assert.throws(() => g.publicSupabaseConfig('preview',staging,key), /isolation/);
  }
  for (const key of [undefined,'sb_secret_unknown',jwt(g.PRODUCTION_REF,'service_role'),anon]) {
    assert.throws(() => g.serverSupabaseConfig('preview',staging,anon,key), /isolation/);
  }
});
test('production configuration cannot point at staging; public key cannot be privileged', () => {
  assert.throws(() => g.publicSupabaseConfig('production',staging,anon));
  assert.throws(() => g.publicSupabaseConfig('production',prod,'sb_secret_foo'));
  assert.throws(() => g.publicSupabaseConfig('production',prod,jwt(g.PRODUCTION_REF,'service_role')));
  assert.equal(g.publicSupabaseConfig('production',prod,'sb_publishable_fixture').url,prod);
});
test('no hard-coded fallback and no unknown browser environment', () => {
  assert.throws(() => g.publicSupabaseConfig('local',undefined,anon));
  assert.throws(() => g.publicSupabaseConfig(undefined,staging,anon));
  const browser = fs.readFileSync('src/lib/supabaseClient.ts','utf8');
  assert.doesNotMatch(browser,/https:\/\/|sb_publishable_|SUPABASE_SERVICE_ROLE_KEY/);
});
test('server factory blocks mismatch before constructing SDK client', () => {
  const saved = {...process.env};
  try {
    Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:prod,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:svc});
    let calls = 0;
    const mod = load('src/lib/usageLimits.ts', id => id === './deploymentIsolation' ? g : id === '@supabase/supabase-js' ? {createClient:(...args)=>{calls++; return args;}} : require(id));
    assert.throws(() => mod.createSupabaseServerClient(null));
    assert.equal(calls,0);
    process.env.NEXT_PUBLIC_SUPABASE_URL=staging;
    assert.deepEqual(mod.createSupabaseServerClient(null).slice(0,2),[staging,svc]);
    assert.equal(calls,1);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
});
test('preview paid AI denied even with key present; both paid routes stop before external calls', async () => {
  const saved = {...process.env};
  try {
    Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',OPENAI_API_KEY:'fake-not-real'});
    assert.equal(g.paidAiAllowed(process.env),false);
    const security = load('src/lib/apiSecurity.ts');
    for (const name of ['demo-help','analyze-homework']) {
      // Load actual pure routing/validation helpers. Throw if any DB/AI use occurs.
      const cache = new Map();
      function mod(path) {
        if (cache.has(path)) return cache.get(path);
        const result = load(path,id => {
          if (id === 'next/server') return require(id);
          if (id === '@/lib/deploymentIsolation') return g;
          if (id === '@/lib/apiSecurity') return security;
          if (id === 'openai' || id === '@/lib/anonymousUsage' || id === '@/lib/atomicUsage' || id === '@/lib/usageLimits' || id === '@/lib/sessionOwnership' || id === '@/lib/learningMemory') return new Proxy({}, {get:(_, key)=>key==='__esModule'?false:()=>{throw Error('unexpected network dependency');}});
          if (id.startsWith('@/')) return mod('src/'+id.slice(2)+'.ts');
          if (id.startsWith('./')) return mod(path.slice(0,path.lastIndexOf('/')+1)+id.slice(2)+'.ts');
          return require(id);
        });
        cache.set(path,result); return result;
      }
      const route = mod('src/app/api/'+name+'/route.ts');
      const body = name === 'demo-help' ? {message:'Help solve 3x+5=17',currentProblem:'Solve 3x+5=17', mode:'hint'} : {};
      const result = await route.POST(new Request('https://preview.example/api/'+name,{method:'POST',body:JSON.stringify(body)}));
      assert.equal(result.status,503,name);
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
});

test('health check is preview-only and does not touch network on wrong configuration', async () => {
  const saved = {...process.env}, originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {calls++; return new Response('{}',{status:200});};
    const client = {from(){calls++;return {select(){return {limit:async()=>({error:null})};}};},rpc:async(name,args)=>{calls++;assert.ok(['stepwise_transition_usage','stepwise_transition_anonymous_usage','stepwise_authorize_ai_dispatch_v2','stepwise_record_ai_call_v2'].includes(name));assert.equal(args.p_action,'health_probe');return {error:{code:'22023'}};}};
    const route = load('src/app/api/preview-health/route.ts',id => {
      if(id==='@/lib/deploymentIsolation')return g;
      if(id==='@/lib/requestAdmission')return load('src/lib/requestAdmission.ts');
      if(id==='@/lib/usageLimits')return {createSupabaseServerClient:()=>client};
      return require(id);
    });
    Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'production'});
    assert.equal((await route.GET(new Request('https://preview.example/api/preview-health'))).status,404);
    Object.assign(process.env,{VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:prod,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:svc});
    assert.equal((await route.GET(new Request('https://preview.example/api/preview-health'))).status,503);
    assert.equal(calls,0);
    process.env.NEXT_PUBLIC_SUPABASE_URL=staging;
    const res=await route.GET(new Request('https://preview.example/api/preview-health'));
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{ok:true,environment:'preview',database:'staging',paidAi:'disabled'});
    assert.equal(calls,6);
  } finally {
    globalThis.fetch=originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
});

test('authenticated server requests require the live user session RPC with only public key',async()=>{
 const saved={...process.env};
 try {
  Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:staging,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:svc});
  let active=true, authError=null, rpcError=null, user={id:'verified-user',is_anonymous:false},calls=[];
  const mod=load('src/lib/usageLimits.ts',id=>id==='./deploymentIsolation'?g:id==='@supabase/supabase-js'?{createClient:(url,key,opts)=>{
   calls.push(['client',url,key,opts.global.headers.Authorization]);
   return {auth:{getUser:async token=>{calls.push(['getUser',token]);return {data:{user},error:authError};}},rpc:async name=>{calls.push(['rpc',name]);return {data:active,error:rpcError};}};
  }}:require(id));
  assert.equal((await mod.getAuthenticatedUser('fixture-token')).id,'verified-user');
  assert.deepEqual(calls,[['client',staging,anon,'Bearer fixture-token'],['getUser','fixture-token'],['rpc','stepwise_session_active']]);
  active=false;assert.equal(await mod.getAuthenticatedUser('fixture-token'),null);
  active=true;rpcError={code:'unavailable'};assert.equal(await mod.getAuthenticatedUser('fixture-token'),null);
  rpcError=null;user={id:'fixture',is_anonymous:true};calls=[];assert.equal(await mod.getAuthenticatedUser('fixture-token'),null);assert.equal(calls.some(c=>c[0]==='rpc'),false);
  user={id:'fixture'};authError={code:'bad'};calls=[];assert.equal(await mod.getAuthenticatedUser('fixture-token'),null);assert.equal(calls.some(c=>c[0]==='rpc'),false);
 } finally {
  for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];
  Object.assign(process.env,saved);
 }
});

test('candidate hosted launch stays closed regardless of a configured provider key or approval variable',()=>{
 for(const VERCEL_ENV of ['preview','production']) assert.equal(g.paidAiAllowed({VERCEL:'1',VERCEL_ENV,OPENAI_API_KEY:'fixture',STEPWISE_STUDENT_LAUNCH_APPROVED:'true'}),false);
 assert.equal(g.paidAiAllowed({}),true);
});

test('tutor eligibility uses only the validated project public key and caller token; all non-true responses fail closed',async()=>{
 const saved={...process.env};
 try {
  Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:staging,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:svc});
  let outcome={data:true,error:null},fail=false,calls=[];
  const mod=load('src/lib/usageLimits.ts',id=>id==='./deploymentIsolation'?g:id==='@supabase/supabase-js'?{createClient:(url,key,opts)=>{
   calls.push(['client',url,key,opts.global.headers.Authorization]);
   return {rpc:async (name,...args)=>{calls.push(['rpc',name,args]);if(fail)throw Error('network');return outcome;}};
  }}:require(id));
  assert.equal(await mod.getTutorEligibility(null),false);assert.deepEqual(calls,[]);
  assert.equal(await mod.getTutorEligibility('fixture-token'),true);
  assert.deepEqual(calls,[['client',staging,anon,'Bearer fixture-token'],['rpc','stepwise_tutor_eligible',[]]]);
  for (const data of [false,null,'true',{eligible:true},[true]]) {
   outcome={data,error:null};assert.equal(await mod.getTutorEligibility('fixture-token'),false);
  }
  outcome={data:true,error:{code:'unavailable'}};assert.equal(await mod.getTutorEligibility('fixture-token'),false);
  fail=true;assert.equal(await mod.getTutorEligibility('fixture-token'),false);
 } finally {
  for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];
  Object.assign(process.env,saved);
 }
});

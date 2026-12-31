import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
const api={};
const require=createRequire(import.meta.url);
new Function('exports','require',ts.transpileModule(fs.readFileSync('src/lib/requestAdmission.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(api,require);
const hosted={VERCEL:'1',VERCEL_ENV:'preview'};
const request=(headers={})=>new Request('https://preview.example/api/demo-help',{method:'POST',headers,body:'{}'});

test('canonical networks normalize IPv6 prefixes and mapped IPv4; reject ambiguous metadata',()=>{
 assert.equal(api.canonicalNetwork('192.0.2.1'),'v4:192.0.2.1');
 assert.equal(api.canonicalNetwork('::ffff:192.0.2.1'),'v4:192.0.2.1');
 assert.equal(api.canonicalNetwork('2001:db8:1:2::1'),api.canonicalNetwork('2001:0db8:0001:0002:9:9:9:9'));
 assert.notEqual(api.canonicalNetwork('2001:db8:1:2::1'),api.canonicalNetwork('2001:db8:1:3::1'));
 for(const value of [null,'','192.0.2.1, 192.0.2.2','127.0.0.1:80','fe80::1%eth0','garbage'])assert.equal(api.canonicalNetwork(value),null);
});
test('atomic local network admission counts attempted/invalid requests; returns retry/no-store and recovers',async()=>{
 let time=0;const guard=api.createRequestLimiter(()=>time);
 const route='analyze-homework',headers={'x-vercel-forwarded-for':'192.0.2.1'};
 for(let i=0;i<api.REQUEST_LIMITS[route].network;i++)assert.equal(api.preflightRequest(request(headers),route,hosted,guard),null);
 const denied=api.preflightRequest(request(headers),route,hosted,guard);
 assert.equal(denied.status,429);assert.equal(denied.headers.get('retry-after'),'60');assert.match(denied.headers.get('cache-control'),/no-store/);
 assert.equal(api.preflightRequest(request({'x-vercel-forwarded-for':'192.0.2.2'}),route,hosted,guard),null);
 assert.equal(api.preflightRequest(request(headers),'demo-help',hosted,guard),null);
 time=59001;assert.equal(api.preflightRequest(request(headers),route,hosted,guard).headers.get('retry-after'),'1');
 time=60000;assert.equal(api.preflightRequest(request(headers),route,hosted,guard),null);
});
test('spoofable headers, missing metadata and local environments never create network buckets',()=>{
 const guard=api.createRequestLimiter(()=>0,1);
 for(let i=0;i<200;i++)assert.equal(api.preflightRequest(request({'x-forwarded-for':'198.51.100.1'}),'feedback',hosted,guard),null);
 assert.equal(api.preflightRequest(request({'x-vercel-forwarded-for':'192.0.2.1'}),'feedback',hosted,guard),null);
 for(let i=0;i<200;i++)assert.equal(api.preflightRequest(request({'x-vercel-forwarded-for':'192.0.2.5'}),'feedback',{},guard),null);
});
test('bounded capacity refuses novel identities without evicting current quotas',()=>{
 let now=0;const guard=api.createRequestLimiter(()=>now,2);
 const route='feedback';
 for(let i=0;i<api.REQUEST_LIMITS[route].network;i++)assert.equal(guard.take(route,'network','A'),0);
 assert.equal(guard.take(route,'network','B'),0);
 assert.ok(guard.take(route,'network','C')>0);
 assert.ok(guard.take(route,'network','A')>0);
 assert.equal(guard.take(route,'network','B'),0);
 now=60000;assert.equal(guard.take(route,'network','C'),0);
});
test('independent verified account and network buckets; new token does not change account identity',()=>{
 const guard=api.createRequestLimiter(()=>0),route='feedback';
 for(let i=0;i<api.REQUEST_LIMITS[route].account;i++)assert.equal(api.admitVerifiedAccount(route,'verified-account-a',hosted,guard),null);
 assert.equal(api.admitVerifiedAccount(route,'verified-account-a',hosted,guard).status,429);
 assert.equal(api.admitVerifiedAccount(route,'verified-account-b',hosted,guard),null);
 assert.equal(api.preflightRequest(request({'x-vercel-forwarded-for':'192.0.2.1'}),route,hosted,guard),null);
 assert.equal(api.admitVerifiedAccount(route,'verified-account-a',{},guard),null);
});
test('malformed authorization, declared size and compression rejected before any remote work',()=>{
 for(const authorization of ['Basic abc','Bearer a,b','Bearer','Bearer '+('a'.repeat(8200))])
  assert.equal(api.preflightRequest(request({authorization}),'demo-help',{},api.createRequestLimiter()).status,401);
 assert.equal(api.preflightRequest(request({'content-length':'256001'}),'demo-help',{}).status,413);
 assert.equal(api.preflightRequest(request({'content-length':'1e2'}),'demo-help',{}).status,400);
 assert.equal(api.preflightRequest(request({'content-encoding':'gzip'}),'demo-help',{}).status,415);
 assert.equal(api.preflightRequest(request({authorization:'Bearer test-token','content-encoding':'identity'}),'demo-help',{}),null);
});
test('all guarded routes run admission before reading bodies, auth or provider work; account check after verified authentication',()=>{
 for(const [name,method] of [['transfer-check','POST'],['review-check','POST'],['mastery-check','GET'],['mastery-check','POST'],['demo-help','POST'],['analyze-homework','POST'],['assignments','POST'],['feedback','POST'],['conversations','GET'],['conversations','PATCH'],['preview-health','GET']]){
  const source=fs.readFileSync('src/app/api/'+name+'/route.ts','utf8');
  const start=source.indexOf('export async function '+method+'('),end=source.indexOf('export async function ',start+1);
  const body=source.slice(start,end<0?undefined:end);
  const pre=body.indexOf('preflightRequest(');
  assert.ok(pre>=0,name+method);
  for(const operation of ['await readJsonObject(', 'await getAuthenticatedUser(', 'await fetch(', 'prepareAtomicUsage(']){const pos=body.indexOf(operation);if(pos>=0)assert.ok(pre<pos,name+operation);}
  if(name!=='preview-health')assert.ok(body.indexOf('admitVerifiedAccount(')>body.indexOf('await getAuthenticatedUser('),name+method);
 }
});

test('approved account limits are exact while network and body ceilings remain unchanged',()=>{
 assert.deepEqual(api.REQUEST_LIMITS,{
  'transfer-check':{network:60,account:6,bytes:8000},
  'review-check':{network:60,account:6,bytes:8000},
  'mastery-progress':{network:60,account:12,bytes:0},
  'mastery-check':{network:60,account:6,bytes:8000},
  'demo-help':{network:120,account:15,bytes:256000},
  'analyze-homework':{network:60,account:5,bytes:4400000},
  'assignments':{network:180,account:20,bytes:48000},
  'feedback':{network:60,account:5,bytes:32000},
  'conversation-read':{network:240,account:60,bytes:0},
  'conversation-write':{network:120,account:30,bytes:8000},
  'preview-health':{network:60,account:0,bytes:0}
 });
 const signals=api.createAdmissionTelemetry(()=>0,()=>{});
 for(const [route,limits] of Object.entries(api.REQUEST_LIMITS)){
  if(!limits.account)continue;
  const g=api.createRequestLimiter(()=>0);
  for(let i=0;i<limits.account;i++)assert.equal(api.admitVerifiedAccount(route,'a',hosted,g,signals),null);
  assert.equal(api.admitVerifiedAccount(route,'a',hosted,g,signals).status,429);
  assert.equal(api.admitVerifiedAccount(route,'b',hosted,g,signals),null);
 }
});
test('synthetic shared school IP: 30 distinct accounts, 8 requests each across routes',()=>{
 const g=api.createRequestLimiter(()=>0),signals=api.createAdmissionTelemetry(()=>0,()=>{});
 const headers={'x-vercel-forwarded-for':'192.0.2.10'};
 const mix=['demo-help','demo-help','analyze-homework','assignments','conversation-read','conversation-read','conversation-read','conversation-write'];
 for(let i=0;i<30;i++)for(const route of mix){
  assert.equal(api.preflightRequest(request(headers),route,hosted,g,signals),null);
  assert.equal(api.admitVerifiedAccount(route,'student-'+i,hosted,g,signals),null);
 }
 assert.equal(30*mix.length,240);
});
test('independent instance counters demonstrate local limit is not global',()=>{
 const a=api.createRequestLimiter(()=>0),b=api.createRequestLimiter(()=>0),signals=api.createAdmissionTelemetry(()=>0,()=>{});
 for(const g of [a,b])for(let i=0;i<5;i++)assert.equal(api.admitVerifiedAccount('analyze-homework','same-student',hosted,g,signals),null);
 for(const g of [a,b])assert.equal(api.admitVerifiedAccount('analyze-homework','same-student',hosted,g,signals).status,429);
});
test('denial signals are coarse, bounded, reset and exclude caller data',()=>{
 let now=0;const events=[],g=api.createRequestLimiter(()=>now),signals=api.createAdmissionTelemetry(()=>now,e=>events.push(e));
 const headers={'x-vercel-forwarded-for':'192.0.2.11','authorization':'Bearer private-test-token'};
 for(let i=0;i<1100;i++)api.admitVerifiedAccount('feedback','private-account-id',hosted,g,signals);
 assert.deepEqual(events.map(e=>e.count_at_least),[1,10,100,1000]);
 assert.deepEqual(events[0],{event:'stepwise.request_admission',route:'feedback',reason:'account_limit',count_at_least:1,window_seconds:60});
 api.preflightRequest(request({...headers,authorization:'Basic private-test-token'}),'feedback',hosted,g,signals);
 assert.equal(events.at(-1).reason,'invalid_authorization');
 assert.doesNotMatch(JSON.stringify(events),/private|192\.0\.2\.11/);
 const n=events.length;
 api.preflightRequest(request({authorization:'Basic ignored'}),'feedback',{},g,signals);assert.equal(events.length,n);
 now=60000;
 api.preflightRequest(request({authorization:'Basic ignored'}),'feedback',hosted,g,signals);assert.equal(events.at(-1).count_at_least,1);
});
test('telemetry sink failure never permits or blocks a request differently',()=>{
 const g=api.createRequestLimiter(()=>0),signals=api.createAdmissionTelemetry(()=>0,()=>{throw Error('sink failed');});
 for(let i=0;i<5;i++)assert.equal(api.admitVerifiedAccount('feedback','a',hosted,g,signals),null);
 assert.equal(api.admitVerifiedAccount('feedback','a',hosted,g,signals).status,429);
 assert.equal(api.preflightRequest(request({authorization:'Basic test'}),'feedback',hosted,g,signals).status,401);
});

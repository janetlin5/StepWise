// Live staging only. No service-role key, no paid AI, no real student data.
const REF = 'qupjydslpcwzxherpvbf';
const ORIGIN = 'https://' + REF + '.supabase.co';
const key = process.env.STEPWISE_STAGING_ANON_KEY;
const accounts = [
  { email: 'stepwise-1b6a-a@example.com', password: process.env.STEPWISE_TEST_A_PASSWORD, assignment: '1b6a0000-0000-4000-8000-000000000001', session: '1b6a0000-0000-4000-8000-000000000011' },
  { email: 'stepwise-1b6a-b@example.com', password: process.env.STEPWISE_TEST_B_PASSWORD, assignment: '1b6a0000-0000-4000-8000-000000000002', session: '1b6a0000-0000-4000-8000-000000000012' },
];
class TestFailure extends Error {}
const check = (condition, message) => { if (!condition) throw new TestFailure(message); };
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
check(key && accounts.every(a => a.password), 'Required staging environment secrets missing');
check(accounts[0].password !== accounts[1].password, 'Test accounts must use different passwords');
check(key.startsWith('sb_publishable_') || (key.split('.').length === 3 && claims(key).role === 'anon' && claims(key).ref === REF), 'Only a staging publishable/anon key is permitted');
const tokens = new Map();
let completed = 0;
function pass(name) { completed++; console.log('PASS: ' + name); }
async function request(path, {token, method='GET', body}={}) {
  const url = new URL(path, ORIGIN);
  check(url.origin === ORIGIN, 'Non-staging target refused');
  const headers = {apikey:key, accept:'application/json'};
  if (token) headers.authorization='Bearer '+token;
  if (body !== undefined) headers['content-type']='application/json';
  const response = await fetch(url, {method, headers, body:body === undefined ? undefined : JSON.stringify(body), redirect:'error',signal:AbortSignal.timeout(15000)});
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* never log raw response */ }
  return {status:response.status, json};
}
async function signIn(account) {
  const r = await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email:account.email,password:account.password}});
  check(r.status===200 && typeof r.json?.access_token==='string' && typeof r.json?.refresh_token==='string','Sign-in failed (HTTP '+r.status+')');
  const c=claims(r.json.access_token);
  check(r.json.user?.email===account.email && r.json.user?.id===c.sub && c.role==='authenticated' && c.iss===ORIGIN+'/auth/v1' && typeof c.session_id==='string' && c.exp>Math.floor(Date.now()/1000)+60,'Unexpected staging identity/session claims');
  const session={access:r.json.access_token,refresh:r.json.refresh_token,user:c.sub,session:c.session_id,exp:c.exp};
  tokens.set(account.email,session);
  return session;
}
async function rpc(token) {
  return request('/rest/v1/rpc/stepwise_session_active',{method:'POST',token,body:{}});
}
async function rows(table, column, ids, token) {
  return request('/rest/v1/'+table+'?select=id,user_id&'+column+'=in.('+ids.join(',')+')',{token});
}
async function ownership(a, b) {
  for (const [table, field] of [['assignments','assignment'],['learning_sessions','session']]) {
    const r=await rows(table,'id',accounts.map(x=>x[field]),a.access);
    check(r.status===200 && Array.isArray(r.json) && r.json.length===1 && r.json[0].id===accounts[0][field] && r.json[0].user_id===a.user,'Account A ownership failed: '+table);
    const q=await rows(table,'id',accounts.map(x=>x[field]),b.access);
    check(q.status===200 && Array.isArray(q.json) && q.json.length===1 && q.json[0].id===accounts[1][field] && q.json[0].user_id===b.user,'Account B ownership failed: '+table);
    pass('Two-account positive and negative ownership: '+table);
  }
}
async function revoke(session) {
  return request('/auth/v1/logout?scope=local',{method:'POST',token:session.access});
}

// Deployment-specific protection link, never a project-wide bypass. No user
// token is sent to Vercel until the pinned preview passes staging health.
const ALLOWED_PREVIEW_ORIGINS = new Set(['https://stepwise-1fgf2xwi4-janet-s-projects1.vercel.app','https://stepwise-git-codex-schema-integrity-1a-janet-s-projects1.vercel.app']);
let PREVIEW;
const cookies = new Map();
async function previewBootstrap() {
  const value=process.env.STEPWISE_PREVIEW_SHARE_URL;
  check(value,'Missing deployment-specific preview share secret');
  let url;
  try { url=new URL(value); } catch { throw new TestFailure('Invalid preview share URL'); }
  check(url.origin!=='https://stepwise-axbndpsi2-janet-s-projects1.vercel.app','Secret still targets retired preview; use the newer deployment share link');
  check(ALLOWED_PREVIEW_ORIGINS.has(url.origin),'Secret hostname is not an approved staging preview');
  check(!url.username && !url.password && !url.hash && url.pathname==='/','Secret must be a root preview share URL without embedded credentials or fragment');
  check(url.searchParams.getAll('_vercel_share').length===1 && url.searchParams.get('_vercel_share'),'Secret is missing the private Vercel share parameter');
  check([...url.searchParams.keys()].every(k=>k==='_vercel_share'),'Secret contains unexpected query parameters');
  PREVIEW=url.origin;
  for(let i=0;i<5;i++) {
    const r=await fetch(url,{headers:{cookie:[...cookies.values()].join('; ')},redirect:'manual',signal:AbortSignal.timeout(15000)});
    for(const cookie of r.headers.getSetCookie()) {
      const pair=cookie.split(';',1)[0], name=pair.split('=',1)[0];
      cookies.set(name,pair);
    }
    await r.body?.cancel();
    if(r.status>=300 && r.status<400) {
      const next=new URL(r.headers.get('location')||'',url);
      check(next.origin===PREVIEW && !next.username && !next.password && !next.hash,'Off-preview redirect refused');
      url=next;
      continue;
    }
    check(r.status===200,'Preview protection access failed (HTTP '+r.status+')');
    break;
  }
  const r=await preview('/api/preview-health');
  check(r.status===200 && r.json?.ok===true && r.json.environment==='preview' && r.json.database==='staging' && r.json.paidAi==='disabled','Pinned preview health/isolation failed');
  pass('Pinned protected preview healthy; staging only; paid AI disabled');
}
async function preview(path,{token,method='GET',body,origin=PREVIEW}={}) {
  const url=new URL(path,PREVIEW);
  check(url.origin===PREVIEW && ['/api/preview-health','/api/conversations'].includes(url.pathname),'Preview endpoint refused');
  const headers={accept:'application/json',cookie:[...cookies.values()].join('; ')};
  if(token) headers.authorization='Bearer '+token;
  if(method!=='GET') headers.origin=origin;
  if(body!==undefined) headers['content-type']='application/json';
  const response=await fetch(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
  let json=null;
  try { if(response.headers.get('content-type')?.includes('application/json')) json=await response.json(); else await response.body?.cancel(); } catch {}
  return {status:response.status,json,cache:response.headers.get('cache-control')||''};
}
const endpoint='/api/conversations';
const detail=(id)=>endpoint+'?sessionId='+id;
const statusUpdate=(token,id,status,origin)=>preview(endpoint,{token,method:'PATCH',body:{sessionId:id,status},origin});
const privateRead=(r)=>r.cache.includes('private') && r.cache.includes('no-store');
async function verifyStatus(session,id,expected) {
  for(const [table,column] of [['learning_sessions','status'],['sessions','completion_status']]) {
    const r=await request('/rest/v1/'+table+'?select=id,'+column+'&id=eq.'+id,{token:session.access});
    check(r.status===200 && Array.isArray(r.json) && r.json.length===1 && r.json[0].id===id && r.json[0][column]===expected,'Atomic status evidence failed: '+table);
  }
}
async function previewOwnership(a,b) {
  const anonymous=await preview(endpoint);
  check(anonymous.status===401 && typeof anonymous.json?.message==='string','Unauthenticated application read not denied');
  pass('Vercel application rejects unauthenticated reads');
  for(const [owner,account,other] of [[a,accounts[0],accounts[1]],[b,accounts[1],accounts[0]]]) {
    const list=await preview(endpoint,{token:owner.access});
    check(list.status===200 && privateRead(list) && Array.isArray(list.json?.conversations) && list.json.conversations.some(x=>x.id===account.session) && !list.json.conversations.some(x=>x.id===other.session),'Preview list ownership/no-store failed');
    const own=await preview(detail(account.session),{token:owner.access});
    check(own.status===200 && privateRead(own) && own.json?.session?.id===account.session,'Preview detail ownership/no-store failed');
    const cross=await preview(detail(other.session),{token:owner.access});
    const missing=await preview(detail('1b6a0000-0000-4000-8000-000000000099'),{token:owner.access});
    check(cross.status===404 && missing.status===404 && cross.json?.message===missing.json?.message,'Preview cross-account read boundary failed');
    await verifyStatus(owner,account.session,'active');
  }
  pass('Both Vercel accounts: own list/detail, no-store and foreign/unknown 404');
  for(const [owner,account,other] of [[a,accounts[0],accounts[1]],[b,accounts[1],accounts[0]]]) {
    const foreign=await statusUpdate(owner.access,other.session,'completed');
    const missing=await statusUpdate(owner.access,'1b6a0000-0000-4000-8000-000000000099','completed');
    check(foreign.status===404 && missing.status===404 && foreign.json?.message===missing.json?.message,'Cross-account preview write boundary failed');
    const rejected=await statusUpdate(owner.access,account.session,'completed','https://example.invalid');
    check(rejected.status===403 && typeof rejected.json?.message==='string','Cross-origin write not denied');
    try {
      const changed=await statusUpdate(owner.access,account.session,'completed');
      check(changed.status===200 && typeof changed.json?.message==='string','Owner preview status write failed');
      await verifyStatus(owner,account.session,'completed');
    } finally {
      const restored=await statusUpdate(owner.access,account.session,'active');
      check(restored.status===200,'Fixture status reset failed');
      await verifyStatus(owner,account.session,'active');
    }
  }
  pass('Both accounts: cross-account/cross-origin denial, owner atomic write and fixture reset');
}

async function run() {
  await previewBootstrap();
  const a=await signIn(accounts[0]), b=await signIn(accounts[1]);
  check(a.user!==b.user && a.session!==b.session,'Expected independent accounts and sessions');
  pass('Two real confirmed staging logins');
  for(const s of [a,b]) {const r=await rpc(s.access);check(r.status===200 && r.json===true,'Live session not recognized');}
  pass('Both real sessions accepted by PostgREST RPC');
  await ownership(a,b);
  await previewOwnership(a,b);
  const unauth=await rpc(undefined);
  check([401,403,404].includes(unauth.status),'Anonymous RPC not rejected'); 
  const parts=a.access.split('.');
  const tampered=parts.slice(0,2).join('.')+'.'+(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);
  const forged=await rpc(tampered);
  check([401,403].includes(forged.status),'Tampered JWT not rejected');
  pass('Anonymous and tampered JWT denied');
  const revoked=await revoke(a);
  check([200,204].includes(revoked.status),'Real logout did not succeed: '+revoked.status);
  check(a.exp>Math.floor(Date.now()/1000)+30,'JWT expired before replay; test inconclusive');
  const replay=await rpc(a.access);
  check((replay.status===200 && replay.json===false) || [401,403].includes(replay.status),'Revoked but unexpired token still authorized');
  for (const [table,field] of [['assignments','assignment'],['learning_sessions','session']]) {
    const r=await rows(table,'id',accounts.map(x=>x[field]),a.access);
    check((r.status===200 && Array.isArray(r.json) && r.json.length===0) || [401,403].includes(r.status),'Revoked token could read '+table);
  }
  pass('Real sign-out blocks still-unexpired token on RPC and student reads');
  const revokedRead=await preview(detail(accounts[0].session),{token:a.access});
  const revokedWrite=await statusUpdate(a.access,accounts[0].session,'completed');
  check(revokedRead.status===401 && revokedWrite.status===401 && revokedRead.json?.message && revokedWrite.json?.message,'Revoked token accepted by Vercel API');
  const unaffected=await preview(detail(accounts[1].session),{token:b.access});
  check(unaffected.status===200 && unaffected.json?.session?.id===accounts[1].session,'Other account Vercel read affected by logout');
  pass('Vercel denies revoked-token read and write; other account remains valid');
  const refresh=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:a.refresh}});
  check([400,401,403].includes(refresh.status),'Revoked refresh token not rejected');
  pass('Revoked refresh token denied');
  const still=await rpc(b.access);
  check(still.status===200 && still.json===true,'Account B affected by A sign-out');
  pass('Other account remains authenticated');
  const fresh=await signIn(accounts[0]);
  check(fresh.session!==a.session,'Relogin reused revoked session');
  const freshRpc=await rpc(fresh.access);
  check(freshRpc.status===200 && freshRpc.json===true,'New session not authorized');
  const old=await rpc(a.access);
  check((old.status===200 && old.json===false) || [401,403].includes(old.status),'Old session restored after relogin');
  pass('Fresh login restores only new session');
  await ownership(fresh,b);
  const freshRead=await preview(detail(accounts[0].session),{token:fresh.access});
  const oldRead=await preview(detail(accounts[0].session),{token:a.access});
  check(freshRead.status===200 && freshRead.json?.session?.id===accounts[0].session && oldRead.status===401,'Vercel session relogin boundary failed');
  pass('Vercel fresh login accepted; revoked old session still denied');
}
let failed=false;
try { await run(); }
catch(e) { failed=true; console.error('FAIL: '+(e instanceof TestFailure ? e.message : 'Unexpected test error (details withheld)')); }
finally {
  for(const s of tokens.values()) { try {const r=await revoke(s);if (![200,204,401,403,404].includes(r.status)) {failed=true;console.error('FAIL: test-session cleanup');}} catch {failed=true; console.error('FAIL: test-session cleanup');} }
}
console.log('Checks passed: '+completed);
process.exitCode=failed?1:0;

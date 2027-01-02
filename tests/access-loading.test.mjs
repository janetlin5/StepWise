import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source = ts.createSourceFile('page.tsx', fs.readFileSync('src/app/demo/page.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let outerEffect, innerEffect;
function visit(node) {
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect') {
    const body = node.arguments[0]?.getText(source) ?? '';
    if (body.includes('let received = false') && body.includes('setGate(')) outerEffect = node.arguments[0];
    if (body.includes('let receivedAuthEvent')) innerEffect = node.arguments[0];
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(outerEffect && innerEffect);
const account = {};
new Function('exports',ts.transpileModule(fs.readFileSync('src/lib/accountWorkspace.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(account);
const session = (id, anonymous=false) => ({user:{id,is_anonymous:anonymous},access_token:'fixture'});
function harness(getSession, inner=false, expectedUserId='a') {
  let gate={status:'loading'}, status="loading", interactions, callback, timeout, profileResets=0, resumes=0, loggedIn, cleared=0, started=0, unsubscribed=0;
  const noop = () => {};
  const dependencies = {
    setGate: v => { gate=v; }, accountWorkspaceUser: account.accountWorkspaceUser, expectedUserId,
    setAccessStatus: v => { status = v; },
    window: { setTimeout: fn => { timeout = fn; return 1; }, clearTimeout: noop, sessionStorage: {} },
    transcriptAuthRef: { current: undefined },
    setServerLimitReached: noop, setServerLimitMessage: noop, setIsLoggedIn: v => { loggedIn=v; },
    readFence: { invalidateAll: noop },
    setConversationHistory: noop, setHistoryMessage: noop, setIsLoadingRecentChats: noop, setIsLoadingConversation: noop,
    onWorkspaceReady: () => { resumes++; },
    setLearningProfile: () => { profileResets++; }, createDefaultLearningProfile: () => ({}),
    clearAnonymousTranscript: () => { cleared++; }, loadRemoteLearningProfile: async () => {},
    getSessionIdFromUrl: () => null, loadConversation: noop,
    onWorkspaceLost: () => { started++; },
    setInteractions: v => { interactions = v; },
    supabase: { auth: { getSession, onAuthStateChange: fn => { callback = fn; return { data: { subscription: { unsubscribe: () => { unsubscribed++; } } } }; } } },
  };
  const effect = inner ? innerEffect : outerEffect;
  const js = ts.transpileModule(`const effect = ${effect.getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const cleanup = new Function(...Object.keys(dependencies), `${js}; return effect();`)(...Object.values(dependencies));
  return { gate: () => gate, status: () => status, interactions: () => interactions, profileResets: () => profileResets,
    loggedIn: () => loggedIn, resumes: () => resumes, cleared: () => cleared, started: () => started, unsubscribed: () => unsubscribed,
    event: session => callback('INITIAL_SESSION', session), timeout: () => timeout(), cleanup };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
test('guest and anonymous Auth readiness show the sample practice gate without workspace or legacy quota', async () => {
  for (const visitor of [null,session('guest',true)]) {
    const h = harness(async () => ({ data: { session: visitor }, error: null }));
    assert.deepEqual(h.gate(), {status:'loading'});
    await settle();
    assert.deepEqual(h.gate(), {status:'guest'});
    assert.equal(h.cleared(),1);
    assert.equal(h.interactions(),undefined);
    h.cleanup();
    assert.equal(h.unsubscribed(),1);
  }
});
test('auth rejection, returned errors and timeout never unlock unknown access', async () => {
  for (const getSession of [async () => { throw Error('offline'); }, async () => ({ data: {}, error: Error('offline') })]) {
    const h = harness(getSession);
    await settle();
    assert.deepEqual(h.gate(),{status:'error'});
    h.cleanup();
  }
  const h = harness(() => new Promise(() => {}));
  h.timeout();
  assert.deepEqual(h.gate(),{status:'error'});
  h.event(null);
  assert.deepEqual(h.gate(),{status:'guest'});
  h.cleanup();
});
test('late getSession failure cannot override a resolved auth event; cleanup ignores further events', async () => {
  let reject;
  const h = harness(() => new Promise((_, r) => { reject = r; }));
  h.event(session('a'));
  reject(Error('late failure'));
  await settle();
  assert.deepEqual(h.gate(),{status:'account',userId:'a'});
  h.cleanup();
  h.event(session('b'));
  assert.deepEqual(h.gate(),{status:'account',userId:'a'});
});
test('shared action guard blocks unresolved access, nonaccounts and server limits', () => {
  let declaration;
  function find(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'canUseDemo') declaration = node;
    ts.forEachChild(node, find);
  }
  find(source);
  const js = ts.transpileModule(declaration.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const guard = (ready, loggedIn, exhausted) => new Function('accessReady','isLoggedIn','serverLimitReached','serverLimitMessage','showServerLimitMessage',`${js}; return canUseDemo();`)(ready,loggedIn,exhausted,'',()=>{});
  assert.equal(guard(false,false,false),false);
  assert.equal(guard(false,true,false),false);
  assert.equal(guard(true,false,true),false);
  assert.equal(guard(true,false,false),false);
  assert.equal(guard(true,true,true),false);
  assert.equal(guard(true,true,false),true);
});
test('account transitions remount the workspace and logout removes access; inner guard refuses unexpected account', () => {
  const h=harness(()=>new Promise(()=>{}));
  h.event(session('a'));
  assert.deepEqual(h.gate(),{status:'account',userId:'a'});
  h.event(session('a'));
  assert.deepEqual(h.gate(),{status:'account',userId:'a'});
  h.event(session('b'));
  assert.deepEqual(h.gate(),{status:'account',userId:'b'});
  h.event(null);
  assert.deepEqual(h.gate(),{status:'guest'});
  h.cleanup();
  const i=harness(()=>new Promise(()=>{}),true,'a');
  i.event(session('a'));
  assert.equal(i.loggedIn(),true);
  assert.equal(i.profileResets(),1);
  assert.equal(i.resumes(),1);
  i.event(session('a'));
  assert.equal(i.profileResets(),1);
  assert.equal(i.resumes(),1, "refresh must not reload a conversation");
  i.event(session('b'));
  assert.equal(i.loggedIn(),false);
  assert.equal(i.profileResets(),2);
  assert.equal(i.started(),1);
  i.cleanup();
});

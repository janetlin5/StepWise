import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source=fs.readFileSync('src/app/dashboard/page.tsx','utf8');
const ast=ts.createSourceFile('dashboard.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const account={};
new Function('exports',ts.transpileModule(fs.readFileSync('src/lib/accountWorkspace.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(account);
let effect;
function visit(node){
  if(ts.isCallExpression(node)&&node.expression.getText(ast)==='useEffect'&&!effect)effect=node.arguments[0];
  ts.forEachChild(node,visit);
}
visit(ast);
const effectJs=ts.transpileModule('const run = '+effect.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function harness({session=null,profileError=false,sessionError=false,authError=false,hang=false}={}){
  const state={active:null},timers=new Map();let next=0,listener,reads=0,masteryReads=0,unsubscribed=false;
  const owner={current:null};
  const setter=name=>v=>{state[name]=v;};
  const stubQuery=table=>{
    reads++;
    const chain={}; for(const method of ['select','eq','order','limit','abortSignal'])chain[method]=()=>chain;
    chain.maybeSingle=()=>hang?new Promise(()=>{}):Promise.resolve(table==='learning_profiles'
      ?{data:{profile:{currentSubject:'Algebra'}},error:profileError?new Error('unavailable'):null}
      :{data:{id:'fixture-session'},error:sessionError?new Error('unavailable'):null});return chain;};
  const deps={
    activeOwner:owner,accountWorkspaceUser:account.accountWorkspaceUser,AbortController,
    setTimeout:(fn,ms)=>{const id=++next;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id),
    setReviewOwner:setter('owner'),setLearningProfile:setter('profile'),createDefaultLearningProfile:()=>({}),
    setActiveSession:setter('active'),setSessionLoaded:setter('loaded'),setSessionLoadError:setter('error'),
    setMasteryProgress:setter('mastery'),setMasteryLoaded:setter('masteryLoaded'),
    supabase:{auth:{onAuthStateChange:fn=>{listener=fn; return {data:{subscription:{unsubscribe:()=>{unsubscribed=true;}}}}},getSession:async()=>({data:{session},error:authError?new Error('unavailable'):null})},from:stubQuery},
    fetch:async()=>{masteryReads++;return {ok:true,json:async()=>({families:[]})};}
  };
  const cleanup=new Function(...Object.keys(deps),effectJs+';return run();')(...Object.values(deps));
  const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
  const fire=ms=>{for(const [id,t] of [...timers])if(t.ms===ms){timers.delete(id);void t.fn();}};
  return {state,owner,flush,fire,emit:(event,s)=>listener(event,s),cleanup,get reads(){return reads},get masteryReads(){return masteryReads},get unsubscribed(){return unsubscribed}};
}
const signed={user:{id:'synthetic',is_anonymous:false},access_token:'fixture'};
test('dashboard guest and anonymous sessions never request private history',async()=>{
  for(const session of [null,{user:{id:'guest',is_anonymous:true},access_token:'fixture'}]){
    const h=harness({session});await h.flush();h.fire(0);await h.flush();
    assert.equal(h.reads,0);assert.equal(h.masteryReads,0);assert.equal(h.state.owner,null);assert.equal(h.state.loaded,true);h.cleanup();
  }
});
test('dashboard distinguishes missing auth or failed data from empty learning history',async()=>{
  for(const cfg of [{authError:true},{profileError:true},{sessionError:true}]){
    const h=harness({session:signed,...cfg});await h.flush();h.fire(0);await h.flush();
    assert.equal(h.state.error,true);assert.equal(h.state.loaded,true);assert.equal(h.state.active,null);
    h.cleanup();assert.equal(h.unsubscribed,true);
  }
});
test('dashboard bounds nonresponsive history and clears old account data on sign-out',async()=>{
  const h=harness({session:signed,hang:true});await h.flush();h.fire(0);await h.flush();h.fire(10000);
  assert.equal(h.state.error,true);assert.equal(h.state.loaded,true);
  h.emit('SIGNED_OUT',null);assert.equal(h.state.owner,null);assert.equal(h.state.active,null);assert.equal(h.state.mastery,null);h.cleanup();
});
test('dashboard successful load keeps resume session and resets on account change',async()=>{
  const h=harness({session:signed});await h.flush();h.fire(0);await h.flush();
  assert.equal(h.state.error,false);assert.equal(h.state.active.id,'fixture-session');assert.equal(h.state.owner,'synthetic');
  h.emit('SIGNED_IN',{user:{id:'synthetic-b'},access_token:'fixture2'});
  assert.equal(h.state.active,null);assert.equal(h.state.owner,'synthetic-b');assert.equal(h.state.loaded,false);h.cleanup();
});
test('home accurately labels sample practice and supported topics',()=>{
  const home=fs.readFileSync('src/app/page.tsx','utf8');
  assert.match(home,/Prepared tutoring example/);assert.match(home,/Illustrative conversation, not live AI/);
  assert.doesNotMatch(home,/Try Free Demo|Precalculus|SAT Math/);
});

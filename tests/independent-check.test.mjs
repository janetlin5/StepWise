import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {createRequire} from 'node:module';
const nativeRequire=createRequire(import.meta.url);
const sessionId='a1111111-1111-4111-8111-111111111111';
const owner='22222222-2222-4222-8222-222222222222';
function load(entry,overrides={}){
 const cache=new Map();
 function read(file){
  if(cache.has(file))return cache.get(file);
  const exp={};cache.set(file,exp);
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('exports','require',js)(exp,id=>id in overrides?overrides[id]:id.startsWith('@/')?read('src/'+id.slice(2)+'.ts'):id.startsWith('./')?read(path.join(path.dirname(file),id+'.ts')):nativeRequire(id));
  return exp;
 }
 return read(entry);
}
const math=load('src/lib/independentCheck.ts');
const grade=load('src/lib/equationGrading.ts');
function solve(question){
 const m=question.replace(/\s+/g,'').match(/^Solve(-?\d*)([xy])([+-]\d+)?=(-?\d+)\.$/);
 assert.ok(m,question);
 const a=m[1]===''?1:Number(m[1]);
 return m[2]+'='+((Number(m[4])-Number(m[3]??0))/a);
}
test('independent questions vary signs and solution, remain exact and never disclose answer keys',()=>{
 for(const [source,answer] of [['Solve 3x+5=17.','x=4'],['Solve -2y-3=5.','y=-4'],['Solve x+5=17.','x=12'],['Solve 2x=6.','x=3']]){
  for(let seed=0;seed<30;seed++){
   const qs=math.generateIndependentQuestions(source,answer,seed);
   assert.equal(qs.length,2);
   const answers=qs.map(solve);
   assert.equal(math.scoreIndependentQuestions(qs,answers),2);
   assert.notEqual(answers[0],answers[1]);
   for(const q of qs)assert.equal(grade.gradeExplicitLinearSolve(q,answer)?.completedProblem,false);
   assert.equal(math.scoreIndependentQuestions(qs,[answers[0],answers[0]]),1);
  }
 }
 assert.equal(math.generateIndependentQuestions('Solve 3x+5=17.','3x=12'),null);
 assert.equal(math.generateIndependentQuestions('Solve x^2=4.','x=2'),null);
 assert.equal(math.generateIndependentQuestions('Solve x=4.','x=4'),null);
 assert.equal(math.scoreIndependentQuestions(['Solve x=2.','Solve x=3.'],['a','x=3']),null);
});
function fixture(options={}){
 let row=null, inserts=0, updates=0, pin='Solve 3x+5=17.',turn='turn-1';
 let currentUser=owner, approved=true;
 const db={from(table){
  let filters={},operation='read',value;
  const q={select(){return q},eq(k,v){filters[k]=v;return q},order(){return q},limit(){return q},
    insert(v){operation='insert';value=v;return q},update(v){operation='update';value=v;return q},
    async single(){return q.maybeSingle()},
    async maybeSingle(){
     if(table==='learning_sessions')return {data:filters.user_id===owner&&filters.id===sessionId?{pinned_problem:pin,metadata:{},tutor_thread:{}}:null,error:null};
     if(table==='conversation_messages')return {data:{id:turn,content:'x=4',metadata:{answerEvaluation:{verdict:'correct',completedProblem:true}}},error:null};
     if(table!=='learning_signals')throw Error(table);
     if(operation==='insert'){
      if(row)return {data:null,error:{code:'23505'}};
      row={...value,created_at:new Date().toISOString()};inserts++;return {data:structuredClone(row),error:null};
     }
     if(operation==='update'){
      if(!row||Object.entries(filters).some(([k,v])=>row[k]!==v))return {data:null,error:null};
      row={...row,...value};updates++;return {data:structuredClone(row),error:null};
     }
     return {data:row&&Object.entries(filters).every(([k,v])=>row[k]===v)?structuredClone(row):null,error:null};
    }
  };return q;
 }};
 const route=load('src/app/api/mastery-check/route.ts',{
  '@/lib/usageLimits':{getBearerToken:()=>currentUser?'fixture':null,getAuthenticatedUser:async()=>currentUser?{id:currentUser}:null,getTutorEligibility:async()=>approved,createSupabaseServerClient:()=>db},
  '@/lib/deploymentIsolation':{paidAiAllowed:()=>options.closed!==true}
 });
 const request=(action,extra={})=>route.POST(new Request('https://fixture.invalid/api/mastery-check',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,sessionId,...extra})}));
 return {request,get row(){return row},get inserts(){return inserts},get updates(){return updates},expire(){row.created_at=new Date(Date.now()-math.CHECK_TTL_MS-1).toISOString()},setPin(p){pin=p},setTurn(t){turn=t},setUser(u){currentUser=u},deny(){approved=false}};
}
test('one checkpoint per owned session; concurrent starts and submissions settle once, replay is idempotent',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-only';
 const f=fixture();
 const starts=await Promise.all([f.request('start'),f.request('start',{sessionId:sessionId.toUpperCase()})]);
 const [one,two]=await Promise.all(starts.map(r=>r.json()));
 assert.equal(starts[0].status,200);assert.deepEqual(one,two);assert.equal(f.inserts,1);assert.equal(one.questions.length,2);
 const answers=one.questions.map(solve);
 const result=await Promise.all([f.request('submit',{answers}),f.request('submit',{answers:['x=100','x=101']})]);
 const [a,b]=await Promise.all(result.map(r=>r.json()));
 assert.deepEqual(a,b);assert.equal(f.updates,1);
 assert.ok(['passed','review'].includes(a.status));
 assert.deepEqual(Object.keys(f.row.metadata).sort(),['score','version']);
 const repeated=await (await f.request('submit',{answers})).json();
 assert.deepEqual(repeated,a);assert.equal(f.updates,1);
 f.setUser('another-owner');assert.equal((await f.request('start')).status,404);
});
test('fresh check requires exact source, refuses intervening turns, fails closed and does not store invalid answers',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-only';
 const f=fixture();
 f.setPin('Solve x^2=4.');assert.equal((await f.request('start')).status,409);assert.equal(f.inserts,0);
 f.setPin('Solve 3x+5=17.');
 assert.equal((await f.request('start')).status,200);
 assert.equal((await f.request('submit',{answers:['x=2','student@example.com']})).status,400);
 assert.equal((await f.request('submit',{answers:['malformed','x=3']})).status,400);
 assert.equal(f.updates,0);
 f.setPin('Solve 2x=8.');assert.equal((await f.request('submit',{answers:['x=2','x=3']})).status,409);
 f.setPin('Solve 3x+5=17.');
 f.setTurn('turn-2');assert.equal((await f.request('submit',{answers:['x=2','x=3']})).status,409);
 assert.equal(f.updates,0);
 f.setUser(null);assert.equal((await f.request('start')).status,401);
 f.setUser(owner);f.deny();assert.equal((await f.request('start')).status,403);
 assert.equal((await fixture({closed:true}).request('start')).status,503);
});
test('expired checks cannot be scored or renewed and service credentials are required',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-only';
 const f=fixture();
 const pending=await (await f.request('start')).json();
 f.expire();
 assert.equal((await (await f.request('submit',{answers:pending.questions.map(solve)})).json()).status,'expired');
 assert.equal((await (await f.request('start')).json()).status,'expired');
 assert.equal(f.updates,0);assert.equal(f.inserts,1);
 delete process.env.SUPABASE_SERVICE_ROLE_KEY;
 assert.equal((await fixture().request('start')).status,503);
});
test('regular tutoring and repeated completion never promote legacy mastery or independence',()=>{
 const p=load('src/lib/learningProfile.ts');
 let profile=p.createDefaultLearningProfile();
 for(let i=0;i<10;i++)profile=p.updateLearningProfile(profile,{skills:['Algebra'],mode:'check_work',problemText:'Solve 2x=6.',studentMessage:'x=3',answerVerdict:'correct',completedProblem:true});
 assert.equal(profile.completedProblems,1);
 assert.deepEqual(profile.strongSkills,[]);
 assert.deepEqual(profile.skillMastery,[]);
 assert.equal(profile.problemHistory[0].solvedIndependently,false);
 assert.notEqual(profile.independenceLevel,'mostly_independent');
});

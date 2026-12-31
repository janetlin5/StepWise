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
const mastery=load('src/lib/masteryEvidence.ts');
const day=86400000;
function evidence(index,time,{family='two_step',score=2,difficulty='standard',user=owner,version=math.EVIDENCE_VERSION}={}){
 const session='b0000000-0000-4000-8000-'+String(index).padStart(12,'0');
 return {id:math.checkpointId(user,session),user_id:user,session_id:session,signal_type:score===2?math.CHECK_PASSED:math.CHECK_REVIEW,created_at:new Date(time-60000).toISOString(),metadata:{version,score,family,difficulty,settledAt:new Date(time).toISOString()}};
}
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
 const history=options.history??[]; let reads=0;
 const db={from(table){
  let filters={},operation='read',value,terms=[],since="",max=0;
  const q={select(){return q},eq(k,v){filters[k]=v;return q},order(){return q},limit(n){max=n;return q},in(k,v){terms=v;return q},gte(k,v){since=v;return q},abortSignal(signal){assert.ok(signal instanceof AbortSignal);return q},
    then(resolve){reads++;assert.equal(table,"learning_signals");assert.equal(filters.user_id,currentUser);assert.equal(max,121);assert.deepEqual(terms,[math.CHECK_PASSED,math.CHECK_REVIEW]);assert.ok(since);resolve(options.historyError?{data:null,error:{code:"fixture"}}:{data:[...history,...(row?[row]:[])].filter(r=>r.user_id===filters.user_id&&terms.includes(r.signal_type)&&r.created_at>=since).slice(0,max),error:null});},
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
 return {request,progress:()=>route.GET(new Request("https://fixture.invalid/api/mastery-check")),get reads(){return reads},get row(){return row},markLegacy(){row.metadata.version=math.CHECK_VERSION;delete row.metadata.family;delete row.metadata.difficulty;},get inserts(){return inserts},get updates(){return updates},expire(){row.created_at=new Date(Date.now()-math.CHECK_TTL_MS-1).toISOString()},setPin(p){pin=p},setTurn(t){turn=t},setUser(u){currentUser=u},deny(){approved=false}};
}
test('one checkpoint per owned session; concurrent starts and submissions settle once, replay is idempotent',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-only';
 const f=fixture();
 const starts=await Promise.all([f.request('start'),f.request('start',{sessionId:sessionId.toUpperCase()})]);
 const [one,two]=await Promise.all(starts.map(r=>r.json()));
 assert.equal(starts[0].status,200);assert.deepEqual(one,two);assert.equal(f.inserts,1);assert.equal(one.questions.length,2);assert.equal(one.difficulty,"standard");assert.equal(one.family,"two_step");
 const answers=one.questions.map(solve);
 const result=await Promise.all([f.request('submit',{answers}),f.request('submit',{answers:['x=100','x=101']})]);
 const [a,b]=await Promise.all(result.map(r=>r.json()));
 assert.deepEqual(a,b);assert.equal(f.updates,1);
 assert.ok(['passed','review'].includes(a.status));
 assert.deepEqual(Object.keys(f.row.metadata).sort(),['difficulty','family','score','settledAt','version']);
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

test('family-scoped spaced checks, same-day repetition, legacy evidence, stale dates, and review reset',()=>{
 const now=Date.UTC(2026,11,30,20);
 const at=(index,days,options)=>evidence(index,now-days*day,options);
 const status=(rows,family="two_step")=>mastery.summarizeMastery(rows,owner,now).families.find(f=>f.family===family);
 const rows=[at(1,5),at(2,3),at(3,1)];
 assert.equal(status(rows).status,"consistent");assert.equal(status(rows).nextDifficulty,"challenge");
 assert.equal(status(rows,"addition").status,"not_yet_checked");
 assert.equal(status([at(1,1),at(2,1.1),at(3,1.2)]).spacedPasses,1);
 assert.equal(status([rows[0],rows[0],rows[0]]).spacedPasses,1);
 assert.equal(status([at(1,5),at(2,3),at(3,1,{family:"addition"})]).nextDifficulty,"standard");
 assert.equal(status([...rows,at(4,0.5,{score:1})]).status,"review_needed");
 assert.equal(status([...rows,at(4,0.5,{score:1}),at(5,0.1)]).spacedPasses,1);
 assert.equal(status([at(1,12),at(2,10),at(3,7)]).status,"review_due");
 assert.equal(status([at(1,34),at(2,33),at(3,32)]).status,"not_yet_checked");
 assert.equal(status(rows.map((r,i)=>at(i+1,1+i,{user:"foreign-owner"}))).spacedPasses,0);
 const legacy=rows.map((r,i)=>at(i+1,1+i,{version:math.CHECK_VERSION}));
 assert.equal(mastery.summarizeMastery(legacy,owner,now).legacyChecks,3);assert.equal(status(legacy).nextDifficulty,"standard");
 assert.equal(mastery.summarizeMastery(Array(121).fill(rows[0]),owner,now),null);
 const corrupt=at(4,0.5,{score:0});corrupt.metadata.family="unknown";
 assert.equal(mastery.summarizeMastery([...rows,corrupt],owner,now),null);
});
test('server selects challenge only for consistent same-family evidence; progress exposes only aggregates',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only";
 const now=Date.now(), history=[evidence(1,now-5*day),evidence(2,now-3*day),evidence(3,now-day),evidence(4,now-day,{family:"addition",user:"other-owner"})];
 const f=fixture({history});
 const result=await f.progress(), aggregate=await result.json();
 assert.equal(result.status,200);assert.equal(result.headers.get("cache-control"),"private, no-store");
 assert.equal(aggregate.families.find(x=>x.family==="two_step").nextDifficulty,"challenge");
 assert.equal(aggregate.families.find(x=>x.family==="addition").spacedPasses,0);
 assert.ok(!JSON.stringify(aggregate).includes(owner));assert.ok(!JSON.stringify(aggregate).includes("settledAt"));
 const pending=await (await f.request("start",{family:"addition",difficulty:"standard",score:2})).json();
 assert.equal(pending.difficulty,"challenge");assert.equal(pending.family,"two_step");
 assert.equal(math.scoreIndependentQuestions(pending.questions,pending.questions.map(solve)),2);
 const scored=await (await f.request("submit",{answers:pending.questions.map(solve),score:0})).json();
 assert.equal(scored.score,2);assert.equal(f.row.metadata.difficulty,"challenge");
 const fallback=fixture({historyError:true});
 assert.equal((await fallback.progress()).status,503);
 assert.equal((await (await fallback.request("start",{difficulty:"challenge"})).json()).difficulty,"standard");
 f.setUser(null);assert.equal((await f.progress()).status,401);
 f.setUser(owner);f.deny();assert.equal((await f.progress()).status,403);
 assert.equal((await fixture({closed:true}).progress()).status,503);
});
test('challenge retains the operation family, exact answers and fresh equation roots',()=>{
 for(const [src,answer] of [['Solve x+5=17.','x=12'],['Solve 3x=12.','x=4'],['Solve -3y+5=17.','y=-4']]){
  for(let i=0;i<30;i++){
   const questions=math.generateIndependentQuestions(src,answer,i,"challenge");
   assert.equal(questions.length,2);
   assert.equal(questions.every(q=>math.equationFamily(q)===math.equationFamily(src)),true);
   assert.equal(math.scoreIndependentQuestions(questions,questions.map(solve)),2);
   assert.ok(questions.every(q=>Math.abs(Number(solve(q).split("=")[1]))>=10));
  }
 }
});

test('dashboard uses authenticated aggregate evidence and clears it across account changes',()=>{
 const page=fs.readFileSync('src/app/dashboard/page.tsx','utf8');
 assert.match(page,/fetch\("\/api\/mastery-check"/);
 assert.match(page,/Authorization:`Bearer \$\{session.access_token\}`/);
 assert.match(page,/setMasteryProgress\(null\)/);
 assert.match(page,/current===generation/);
 assert.match(page,/subscription.unsubscribe\(\)/);
 assert.match(page,/Verified progress is not available/);
 assert.doesNotMatch(page,/profile\.strongSkills|profile\.skillMastery|loadLearningProfile\(/);
});

test('v1 pending and terminal evidence survives rollout without gaining mastery credit',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only";
 const f=fixture(), pending=await (await f.request("start")).json();
 const originalId=f.row.id;
 f.markLegacy();
 const resumed=await (await f.request("start")).json();
 assert.equal(resumed.difficulty,undefined);assert.deepEqual(resumed.questions,pending.questions);
 const finished=await (await f.request("submit",{answers:resumed.questions.map(solve)})).json();
 assert.equal(finished.score,2);assert.equal(f.row.id,originalId);
 assert.deepEqual(f.row.metadata,{version:math.CHECK_VERSION,score:2});
 const progress=await (await f.progress()).json();
 assert.equal(progress.legacyChecks,1);
 assert.equal(progress.families.every(x=>x.spacedPasses===0&&x.nextDifficulty==="standard"),true);
 assert.equal(f.inserts,1);assert.equal(f.updates,1);
});

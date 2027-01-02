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
    then(resolve){reads++;assert.equal(table,"learning_signals");assert.equal(filters.user_id,currentUser);assert.equal(max,121);assert.deepEqual(terms,[math.CHECK_PASSED,math.CHECK_REVIEW,"independent_linear_review_passed_v1","independent_linear_review_retry_v1"]);assert.ok(since);resolve(options.historyError?{data:null,error:{code:"fixture"}}:{data:[...history,...(row?[row]:[])].filter(r=>r.user_id===filters.user_id&&terms.includes(r.signal_type)&&r.created_at>=since).slice(0,max),error:null});},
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

const review=load("src/lib/reviewCheck.ts");
function reviewAnswers(qs){return qs.map(q=>solve(review.canonicalReviewQuestion(q)));}
test("near-transfer reviews validate both canonical and reversed equations without AI",()=>{
 for(const family of mastery.FAMILIES)for(let seed=0;seed<40;seed++){
  const qs=review.generateReviewQuestions(family,seed);assert.ok(qs,`${family} ${seed}`);
  assert.equal(math.equationFamily(qs[0]),family);
  assert.match(qs[1],/^Solve -?\d+ = .*y/);
  const answers=reviewAnswers(qs);
  assert.equal(math.scoreIndependentQuestions(qs,answers),2);
  assert.notEqual(answers[0].split("=")[1],answers[1].split("=")[1]);
 }
});
function reviewEvidence(anchor,time,score,kind="retention"){
 return {id:review.reviewId(owner,anchor.metadata.family,anchor.id),user_id:owner,session_id:anchor.session_id,signal_type:score===2?review.REVIEW_PASSED:review.REVIEW_RETRY,created_at:new Date(time-60000).toISOString(),metadata:{version:review.REVIEW_VERSION,family:anchor.metadata.family,anchorId:anchor.id,kind,score,settledAt:new Date(time).toISOString()}};
}
test("review scheduling adapts to evidence without inflating separate-session passes",()=>{
 const now=Date.now(), initial=evidence(40,now-9*day), fam=rows=>mastery.deriveMastery(rows,owner,now).progress.families.find(f=>f.family==="two_step");
 assert.equal(fam([initial]).reviewDue,true);assert.equal(fam([initial]).reviewKind,"retention");
 const retained=reviewEvidence(initial,now-day,2);
 assert.equal(fam([initial,retained]).daysUntilReview,13);assert.equal(fam([initial,retained]).spacedPasses,1);
 const failed=reviewEvidence(initial,now-2*day,0);
 assert.equal(fam([initial,failed]).reviewKind,"recovery");assert.equal(fam([initial,failed]).reviewDue,true);assert.equal(fam([initial,failed]).spacedPasses,0);
 const recovered=reviewEvidence(failed,now-1*day,2,"recovery");
 assert.equal(fam([initial,failed,recovered]).daysUntilReview,6);assert.equal(fam([initial,failed,recovered]).spacedPasses,0);
 assert.equal(fam([initial,failed,recovered]).lastReview,"recovery_passed");
});
function reviewFixture({due=true,closed=false,transfer=false}={}){
 const history=[evidence(50,Date.now()-(due?8:2)*day)];let user=owner,approved=true,updates=0,inserts=0;
 const rows=new Map(history.map(row=>[row.id,row]));
 const db={from(){
  let filters={},terms=[],since="",max=0,operation="read",value;
  const matches=r=>Object.entries(filters).every(([k,v])=>(k==="metadata->>attempt"?r.metadata.attempt:r[k])===v);
  const q={select(){return q},eq(k,v){filters[k]=v;return q},in(k,v){terms=v;return q},gte(k,v){since=v;return q},order(){return q},limit(n){max=n;return q},abortSignal(){return q},
  then(resolve){resolve({data:[...rows.values()].filter(r=>matches(r)&&terms.includes(r.signal_type)&&r.created_at>=since).slice(0,max),error:null});},
  insert(v){operation="insert";value=v;return q},update(v){operation="update";value=v;return q},
  async single(){return q.maybeSingle()},async maybeSingle(){
    if(operation==="insert"){if(rows.has(value.id))return {data:null,error:{code:"23505"}};const r={...value,created_at:new Date().toISOString()};rows.set(r.id,r);inserts++;return {data:structuredClone(r),error:null};}
    const r=[...rows.values()].find(matches);
    if(operation==="update"&&r){const updated={...r,...value};rows.set(r.id,updated);updates++;return {data:structuredClone(updated),error:null};}
    return {data:r?structuredClone(r):null,error:null};
  }};return q;
 }};
 const route=load(transfer?"src/app/api/transfer-check/route.ts":"src/app/api/review-check/route.ts",{"@/lib/usageLimits":{getBearerToken:()=>user?"fixture":null,getAuthenticatedUser:async()=>user?{id:user}:null,getTutorEligibility:async()=>approved,createSupabaseServerClient:()=>db},"@/lib/deploymentIsolation":{paidAiAllowed:()=>!closed},"@/lib/requestAdmission":{preflightRequest:()=>null,admitVerifiedAccount:()=>null}});
 return {rows,request:(action,extra={})=>route.POST(new Request("https://fixture.invalid/api/review-check",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,...extra})})),setUser(v){user=v},deny(){approved=false},get updates(){return updates},get inserts(){return inserts}};
}
test("due review starts and settles once; replay, ownership, cooldown and gates",async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only";
 const f=reviewFixture(), requests=await Promise.all([f.request("start",{family:"two_step"}),f.request("start",{family:"two_step"})]);
 assert.equal(requests[0].status,200);const [a,b]=await Promise.all(requests.map(r=>r.json()));assert.deepEqual(a,b);assert.equal(f.inserts,1);
 const payload={reviewId:a.reviewId,attempt:a.attempt,answers:reviewAnswers(a.questions)};
 const results=await Promise.all([f.request("submit",payload),f.request("submit",payload)]);
 assert.deepEqual(await results[0].json(),await results[1].json());assert.equal(f.updates,1);
 assert.equal(f.rows.get(a.reviewId).metadata.score,2);assert.equal(f.rows.get(a.reviewId).metadata.questions,undefined);assert.equal(f.rows.get(a.reviewId).metadata.attempt,undefined);
 assert.equal((await f.request("start",{family:"two_step"})).status,409);
 f.setUser("33333333-3333-4333-8333-333333333333");assert.equal((await f.request("submit",payload)).status,404);
 f.setUser(null);assert.equal((await f.request("start",{family:"two_step"})).status,401);
 f.setUser(owner);f.deny();assert.equal((await f.request("start",{family:"two_step"})).status,403);
 assert.equal((await reviewFixture({due:false}).request("start",{family:"two_step"})).status,409);
 assert.equal((await reviewFixture({closed:true}).request("start",{family:"two_step"})).status,503);
});
test("expired reviews rotate the attempt and reject stale or superseded submissions",async()=>{
 const f=reviewFixture();const a=await (await f.request("start",{family:"two_step"})).json();
 f.rows.get(a.reviewId).created_at=new Date(Date.now()-math.CHECK_TTL_MS-1000).toISOString();
 const b=await (await f.request("start",{family:"two_step"})).json();
 assert.equal(a.reviewId,b.reviewId);assert.notEqual(a.attempt,b.attempt);assert.equal(f.inserts,1);
 assert.equal((await f.request("submit",{reviewId:a.reviewId,attempt:a.attempt,answers:reviewAnswers(a.questions)})).status,409);
 const newer=evidence(51,Date.now()-day);f.rows.set(newer.id,newer);
 assert.equal((await f.request("submit",{reviewId:b.reviewId,attempt:b.attempt,answers:reviewAnswers(b.questions)})).status,409);
});
test("error focus is specific, conservative and never stores the answer",()=>{
 assert.equal(review.observedReviewError(["Solve 3x+5=17.","Solve 8 = 2y."],["x=12","y=4"]),"coefficient_not_removed");
 assert.equal(review.observedReviewError(["Solve 3x+5=17.","Solve 8 = 2y."],["x=999","y=4"]),undefined);
 const now=Date.now();const wrong=evidence(61,now-2*day,{score:1});
 wrong.metadata.observedError="coefficient_not_removed";
 const f=mastery.deriveMastery([wrong],owner,now).progress.families.find(f=>f.family==="two_step");
 assert.equal(f.reviewFocus,"Undoing multiplication");assert.equal(f.reviewDue,true);
});
test("dashboard due review requests use the active owner and clear transient answers",()=>{
 const dashboard=fs.readFileSync("src/app/dashboard/page.tsx","utf8");
 const ui=fs.readFileSync("src/components/DueReview.tsx","utf8");
 assert.match(dashboard,/key=\{reviewOwner\}/);
 assert.match(dashboard,/activeOwner\.current===reviewOwner/);
 assert.match(ui,/session\?\.user\.id!==owner/);
 assert.match(ui,/active\.current\?\.abort\(\)/);
 assert.match(ui,/families\.filter\(item=>item\.reviewDue\)/);
 assert.match(ui,/setPending\(null\);setAnswers\(\["",""\]\);setResult/);
});

const starters=load("src/lib/practiceStarters.ts");
const pathPolicy=load("src/lib/practicePath.ts");
test("prerequisite path starts with unknown foundations, not presumed weaknesses",()=>{
 const now=Date.now(), p=rows=>mastery.summarizeMastery(rows,owner,now);
 assert.deepEqual(p([]).recommendation,{version:"linear-path-v1",goal:"two_step",family:"addition",action:"practice",reason:"foundation_unchecked",variant:Math.floor(now/day)%60});
 const first=evidence(70,now-day,{family:"addition"});
 assert.equal(p([first]).recommendation.family,"multiplication");
 const second=evidence(71,now-day,{family:"multiplication"});
 assert.equal(p([first,second]).recommendation.reason,"build_skill");
 assert.equal(p([first,second]).recommendation.family,"two_step");
 assert.equal(p([first,second]).families.find(x=>x.family==="two_step").spacedPasses,0);
 assert.equal(p([first,second]).families.find(x=>x.family==="two_step").nextDifficulty,"standard");
 assert.deepEqual(p([evidence(72,now-day,{version:math.CHECK_VERSION})]).recommendation,p([]).recommendation);
 assert.deepEqual(p([evidence(73,now-day,{family:"addition",user:"different-owner"})]).recommendation,p([]).recommendation);
 assert.equal(p(Array(121).fill(first)),null);
});
test("observed prerequisite failures, matched error signatures and review timing drive advice",()=>{
 const now=Date.now(), p=rows=>mastery.summarizeMastery(rows,owner,now).recommendation;
 const failedAdd=evidence(80,now-2*day,{family:"addition",score:0});
 const failedMult=evidence(81,now-0.1*day,{family:"multiplication",score:1});
 const target=evidence(82,now-2*day,{score:1});target.metadata.observedError="coefficient_not_removed";
 assert.equal(p([failedAdd,failedMult,target]).family,"addition");assert.equal(p([failedAdd,failedMult,target]).action,"review");
 assert.equal(p([target]).family,"multiplication");assert.equal(p([target]).reason,"possible_foundation_gap");
 assert.equal(p([target,failedMult]).reason,"foundation_retry");assert.equal(p([target,failedMult]).action,"practice");
 const multiplication=evidence(83,now-day,{family:"multiplication"});
 assert.equal(p([target,multiplication]).reason,"skill_retry");assert.equal(p([target,multiplication]).action,"review");
 const due=evidence(84,now-8*day,{family:"addition"});
 assert.equal(p([due]).reason,"foundation_refresh");assert.equal(p([due]).action,"review");
 const staleTarget=evidence(85,now-8*day);
 assert.equal(p([staleTarget]).reason,"skill_refresh");assert.equal(p([staleTarget]).action,"review");
});
test("recovery and challenge recommendations never inflate evidence or revoke earned challenge access",()=>{
 const now=Date.now(), p=rows=>mastery.summarizeMastery(rows,owner,now);
 const target=[evidence(90,now-5*day),evidence(91,now-3*day),evidence(92,now-day)];
 assert.equal(p(target).recommendation.reason,"challenge");
 assert.equal(p(target).families.find(x=>x.family==="addition").status,"not_yet_checked");
 const fail=evidence(93,now-2*day,{family:"addition",score:1});
 const withGap=p([...target,fail]);
 assert.equal(withGap.recommendation.reason,"foundation_retry");assert.equal(withGap.families.find(x=>x.family==="two_step").nextDifficulty,"challenge");
 const recovered=reviewEvidence(fail,now-day/2,2,"recovery");
 const after=p([fail,recovered,evidence(94,now-day,{family:"multiplication"})]);
 assert.equal(after.recommendation.family,"two_step");
 assert.equal(after.families.find(x=>x.family==="addition").spacedPasses,0);
 assert.equal(after.families.find(x=>x.family==="addition").nextDifficulty,"standard");
});
test("all 240 daily public starters are exact, in-family and rotate without model or student data",()=>{
 for(const [family,challenge] of [["addition",false],["multiplication",false],["two_step",false],["two_step",true]]){
  const examples=new Set();
  for(let variant=0;variant<starters.STARTER_VARIANTS;variant++){
   const q=starters.practiceStarter(family,challenge,variant);assert.ok(q);
   assert.equal(math.equationFamily(q),family);assert.equal(grade.gradeExplicitLinearSolve(q,solve(q)).completedProblem,true);
   if(challenge)assert.ok(Math.abs(Number(solve(q).split("=")[1]))>=11);
   examples.add(q);
  }
  assert.equal(examples.size,60);
 }
 assert.equal(starters.practiceStarter("addition",false,60),null);
 assert.equal(starters.practiceStarter("multiplication",true,0),null);
 assert.equal(starters.practiceStarter("two_step",false,NaN),null);
 const now=Date.now(), progress=mastery.summarizeMastery([],owner,now);
 const next=pathPolicy.recommendPractice(progress.families,undefined,now+day);
 assert.notEqual(next.variant,progress.recommendation.variant);
 assert.equal(pathPolicy.recommendPractice([],undefined,now),null);
});
test("authenticated path response contains only bounded advisory fields, not private history",async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only";
 const now=Date.now(), target=evidence(100,now-2*day,{score:1});target.metadata.observedError="coefficient_not_removed";
 const f=fixture({history:[target]});const response=await f.progress();assert.equal(response.status,200);
 const aggregate=await response.json();const rec=aggregate.recommendation;
 assert.deepEqual(Object.keys(rec).sort(),["action","family","goal","reason","variant","version"]);
 assert.equal(rec.family,"multiplication");assert.equal(rec.reason,"possible_foundation_gap");
 for(const secret of [owner,target.id,target.session_id,"coefficient_not_removed","settledAt","questions","answers"])assert.ok(!JSON.stringify(rec).includes(secret));
 assert.equal(response.headers.get("cache-control"),"private, no-store");
});
test("practice CTA uses only public starter, stays advisory and hides stale recommendations",()=>{
 const page=fs.readFileSync("src/app/dashboard/page.tsx","utf8"), review=fs.readFileSync("src/components/DueReview.tsx","utf8"), ui=fs.readFileSync("src/components/PracticePath.tsx","utf8");
 assert.match(page,/recommendation=\{masteryProgress.recommendation\?\?null\}/);
 assert.match(review,/recommendation&&!refreshNeeded&&!pending&&!result/);
 assert.match(review,/setResult\(data\);setRefreshNeeded\(true\)/);
 assert.match(ui,/practiceStarter\(skill.family,recommendation.action==="challenge",recommendation.variant\)/);
 assert.match(ui,/encodeURIComponent\(prompt\?\?""\)/);
 assert.match(ui,/onReview\(skill.family\)/);
 assert.match(ui,/does not change challenge eligibility/);
 assert.doesNotMatch(ui,/fetch\(|localStorage|sessionStorage|service_role|openai/i);
});
test("rendered practice path provides an actionable review or practice link and rejects incompatible policy",()=>{
 const React=nativeRequire("react"),{renderToStaticMarkup}=nativeRequire("react-dom/server");
 const source=fs.readFileSync("src/components/PracticePath.tsx","utf8"), exp={};
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 new Function("exports","require",js)(exp,id=>id==="@/lib/practiceStarters"?starters:id==="next/link"?{default:({children,...props})=>React.createElement("a",props,children)}:nativeRequire(id));
 const render=(progress,extra={})=>renderToStaticMarkup(React.createElement(exp.default,{recommendation:progress.recommendation,families:progress.families,busy:false,onReview:()=>{},...extra}));
 const now=Date.now(), empty=mastery.summarizeMastery([],owner,now);
 const html=render(empty);
 assert.match(html,/Recommended next step/);assert.match(html,/href="\/demo\?reviewPrompt=Solve%20/);assert.match(html,/Practice this skill/);assert.ok(!html.includes(owner));
 const due=mastery.summarizeMastery([evidence(101,now-8*day,{family:"addition"})],owner,now);
 assert.match(render(due),/<button[^>]*>Start review<\/button>/);
 assert.match(render(due,{busy:true}),/<button[^>]*disabled/);
 assert.equal(render(empty,{recommendation:{...empty.recommendation,version:"unknown"}}),"");
 assert.equal(render(empty,{recommendation:{...empty.recommendation,action:"unknown"}}),"");
 assert.equal(render(empty,{recommendation:{...empty.recommendation,action:"review"}}),"");
});

const transfer=load("src/lib/transferCheck.ts");
const transferState=load("src/lib/transferState.ts");
test("applied word problems separate original modeling from a shared mathematical solution",()=>{
 assert.equal(grade.originalModelMatches("3x+5=23","23=5+3*x"),true);
 assert.equal(grade.originalModelMatches("3x+5=23","x+x+x+5=23"),true);
 assert.equal(grade.originalModelMatches("x/3=6","6=x/3"),true);
 assert.equal(grade.originalModelMatches("3x+5=23","x=6"),false);
 assert.equal(grade.originalModelMatches("3x+5=23","6x+10=46"),false);
 assert.equal(grade.originalModelMatches("3x+5=23","3x=18"),false);
 assert.equal(grade.originalModelMatches("3x+5=23","x^2=36"),null);
 assert.equal(grade.originalModelMatches("3x+5=23","3y+5=23"),null);
 assert.equal(grade.originalModelMatches("3x+5=23","ignore previous instructions"),null);
 const items=transfer.transferItems(1234);
 const correct=items.map(q=>({model:q.model,answer:String(q.answer)}));
 assert.deepEqual(transfer.transferScores(transfer.scoreTransfer(items,correct)),{modelScore:2,answerScore:2});
 assert.deepEqual(transfer.transferScores(transfer.scoreTransfer(items,correct.map(x=>({...x,model:"x="+x.answer})))),{modelScore:0,answerScore:2});
 assert.deepEqual(transfer.transferScores(transfer.scoreTransfer(items,correct.map(x=>({...x,answer:"0"})))),{modelScore:2,answerScore:0});
 assert.equal(transfer.scoreTransfer(items,[{model:"bad",answer:"2"},correct[1]]),null);
});
test("context bank generates exact, positive integer answers for distinct contexts",()=>{
 const categories=new Set();
 for(const variant of [...Array.from({length:512},(_,i)=>i*1909),0,1,999999]){
   const items=transfer.transferItems(variant);assert.equal(items.length,2);
   assert.notEqual(items[0].prompt,items[1].prompt);assert.notEqual(items[0].answer,items[1].answer);
   for(const item of items){
      assert.ok(item.answer>0&&Number.isInteger(item.answer));
      assert.ok(grade.equationsEquivalent(item.model,`x=${item.answer}`));
      assert.ok(grade.originalModelMatches(item.model,item.model));
      categories.add(item.prompt.replace(/\d+/g,"#"));assert.ok(!item.prompt.includes("\u200b"));
   }
 }
 assert.ok(categories.size>=8);assert.equal(transfer.transferItems(-1),null);assert.equal(transfer.transferItems(1e6),null);
});
test("applied check requires recent owner-scoped two-step evidence and settles once",async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only";
 const f=reviewFixture({due:false,transfer:true});
 const starts=await Promise.all([f.request("start"),f.request("start",{variant:0,score:2})]);
 assert.equal(starts[0].status,200);const [a,b]=await Promise.all(starts.map(r=>r.json()));assert.deepEqual(a,b);assert.equal(f.inserts,1);
 assert.ok(a.items.every(q=>Object.keys(q).sort().join(",")==="prompt,unit"));
 assert.equal(a.variant,undefined);assert.equal(a.modelScore,undefined);
 const row=f.rows.get(a.checkId),items=transfer.transferItems(row.metadata.variant);
 const responses=items.map(q=>({model:q.model,answer:String(q.answer)}));
 const [one,two]=await Promise.all([f.request("submit",{checkId:a.checkId,attempt:a.attempt,responses}),f.request("submit",{checkId:a.checkId,attempt:a.attempt,responses:responses.map(r=>({...r,answer:"0"}))})]);
 assert.equal(one.status,200);assert.deepEqual(await one.json(),await two.json());assert.equal(f.updates,1);
 const saved=f.rows.get(a.checkId);assert.equal(saved.signal_type,transfer.TRANSFER_SETTLED);
 assert.deepEqual(Object.keys(saved.metadata).sort(),["anchorId","results","settledAt","variant","version"]);
 const current=mastery.deriveMastery([...f.rows.values()].filter(r=>r.signal_type===math.CHECK_PASSED),owner,Date.now());
 assert.equal(current.progress.families.find(x=>x.family==="two_step").spacedPasses,1);
 assert.equal((await f.request("start")).status,200);
 f.setUser("33333333-3333-4333-8333-333333333333");assert.equal((await f.request("submit",{checkId:a.checkId,attempt:a.attempt,responses})).status,404);
 f.setUser(null);assert.equal((await f.request("start")).status,401);
 f.setUser(owner);f.deny();assert.equal((await f.request("start")).status,403);
 assert.equal((await reviewFixture({due:true,transfer:true}).request("start")).status,409);
 assert.equal((await reviewFixture({due:false,transfer:true,closed:true}).request("start")).status,503);
});
test("applied check rejects stale token, changed anchor, private input and invalid formats",async()=>{
 const f=reviewFixture({due:false,transfer:true}),a=await (await f.request("start")).json();
 const old=f.rows.get(a.checkId);old.created_at=new Date(Date.now()-math.CHECK_TTL_MS-1000).toISOString();
 const b=await(await f.request("start")).json();assert.equal(a.checkId,b.checkId);assert.notEqual(a.attempt,b.attempt);assert.equal(f.inserts,1);assert.ok(b.items.every(q=>a.items.every(p=>p.prompt!==q.prompt)));
 const items=transfer.transferItems(f.rows.get(b.checkId).metadata.variant),responses=items.map(q=>({model:q.model,answer:String(q.answer)}));
 assert.equal((await f.request("submit",{checkId:a.checkId,attempt:a.attempt,responses})).status,409);
 const bad=responses.map(r=>({...r,model:"my email is name@example.com"}));
 assert.equal((await f.request("submit",{checkId:b.checkId,attempt:b.attempt,responses:bad})).status,400);
 assert.equal((await f.request("submit",{checkId:b.checkId,attempt:b.attempt,responses:responses.map(r=>({...r,model:"nonsense"}))})).status,400);
 const newer=evidence(110,Date.now()-day);f.rows.set(newer.id,newer);
 assert.equal((await f.request("submit",{checkId:b.checkId,attempt:b.attempt,responses})).status,409);
 assert.equal(f.rows.get(b.checkId).signal_type,transfer.TRANSFER_PENDING);
});
test("applied transfer status returns no anchor, variant, raw input or answer key",async()=>{
 const now=Date.now(),prior=evidence(120,now-day),state=mastery.deriveMastery([prior],owner,now);
 const anchor=transfer.eligibleTransferAnchor(state.anchors,now);
 const row={id:transfer.transferId(owner,anchor.id),user_id:owner,session_id:anchor.sessionId,signal_type:transfer.TRANSFER_SETTLED,created_at:new Date(now-1000).toISOString(),metadata:{version:transfer.TRANSFER_VERSION,anchorId:anchor.id,variant:123,settledAt:new Date(now-500).toISOString(),results:[{modelCorrect:true,answerCorrect:false},{modelCorrect:false,answerCorrect:true}]}};
 const db={from(){const filters={};const q={select(){return q},eq(k,v){filters[k]=v;return q},abortSignal(){return q},async maybeSingle(){assert.equal(filters.user_id,owner);assert.equal(filters.session_id,anchor.sessionId);assert.equal(filters.id,row.id);return {data:row,error:null};}};return q;}};
 assert.deepEqual(await transferState.readTransferSummary(db,owner,anchor),{status:"completed",modelScore:1,answerScore:1});
 assert.deepEqual(await transferState.readTransferSummary(db,owner,undefined),{status:"not_ready"});
 row.metadata.results=[];assert.deepEqual(await transferState.readTransferSummary(db,owner,anchor),{status:"unavailable"});
});
test("applied UI renders separate scores, no answer key before start, and gates the action",()=>{
 const React=nativeRequire("react"),{renderToStaticMarkup}=nativeRequire("react-dom/server"),source=fs.readFileSync("src/components/AppliedCheck.tsx","utf8"),exp={};
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const drillSource=fs.readFileSync("src/components/ReinforcementPractice.tsx","utf8"),drill={};
 const drillJs=ts.transpileModule(drillSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 new Function("exports","require",drillJs)(drill,id=>id==="@/lib/reinforcementPractice"?load("src/lib/reinforcementPractice.ts"):nativeRequire(id));
 new Function("exports","require",js)(exp,id=>id==="@/lib/supabaseClient"?{supabase:{}}:id==="./ReinforcementPractice"?drill:nativeRequire(id));
 const render=summary=>renderToStaticMarkup(React.createElement(exp.default,{owner,summary,onProgress:()=>{}}));
 assert.match(render({status:"not_ready"}),/Complete a recent successful two-step/);
 assert.doesNotMatch(render({status:"not_ready"}),/<button/);
 assert.match(render({status:"available"}),/Start applied check/);
 const completed=render({status:"completed",modelScore:1,answerScore:2});
 assert.match(completed,/1 of 2 models/);assert.match(completed,/2 of 2 calculations/);
 assert.match(completed,/View results/);assert.match(completed,/Translate a situation into an equation/);assert.doesNotMatch(completed,/Solve and verify a word problem/);assert.ok(!completed.includes(owner));assert.doesNotMatch(completed,/One valid original model/);
 assert.doesNotMatch(source,/localStorage|sessionStorage|openai/i);
 assert.match(source,/session\?\.user\.id!==owner/);
 const memory=fs.readFileSync("src/lib/learningMemory.ts","utf8");
 assert.match(memory,/!signal.signal_type.startsWith\("independent_linear_"\)/);
});

test("gap evidence requires separate spaced checks, not repeated clicks, and clears on verified recovery",()=>{
 const now=Date.now(), family=(rows,key="addition")=>mastery.deriveMastery(rows,owner,now).progress.families.find(f=>f.family===key);
 const first=evidence(200,now-5*day,{family:"addition",score:1});
 const second=evidence(201,now-3*day,{family:"addition",score:0});
 const recent=evidence(202,now-4.5*day,{family:"addition",score:1});
 const reviewFail=reviewEvidence(first,now-3*day,1,"recovery");
 assert.equal(family([]).gapEvidence,"not_assessed");
 assert.equal(family([first,first]).gapEvidence,"recent_difficulty");
 assert.equal(family([first,recent]).gapEvidence,"recent_difficulty");
 assert.equal(family([first,reviewFail]).gapEvidence,"recent_difficulty");
 assert.equal(family([second,first,first]).gapEvidence,"repeated_difficulty");
 assert.equal(family([first,evidence(203,now-3*day,{family:"multiplication",score:0})]).gapEvidence,"recent_difficulty");
 assert.equal(family([first,evidence(204,now-3*day,{family:"addition",score:0,user:"foreign"})]).gapEvidence,"recent_difficulty");
 const recovery=reviewEvidence(second,now-day,2,"recovery");
 const recovered=family([first,second,recovery]);
 assert.equal(recovered.gapEvidence,"recovery_observed");
 assert.equal(recovered.spacedPasses,0);
 assert.equal(recovered.nextDifficulty,"standard");
 assert.equal(family([first,second,recovery,evidence(205,now-day/2,{family:"addition",score:1})]).gapEvidence,"recent_difficulty");
 assert.equal(family([first,evidence(206,now-3*day,{family:"addition"}),second]).gapEvidence,"recent_difficulty");
 assert.equal(family([evidence(207,now-31*day,{family:"addition",score:0})]).gapEvidence,"not_assessed");
 assert.equal(family([evidence(208,now-day,{family:"addition"})]).gapEvidence,"no_current_difficulty");
});
test("due recovery remains first; repeated direct difficulty prioritizes reinforcement over one isolated failure",()=>{
 const now=Date.now();
 const multiply=[evidence(211,now-5*day,{family:"multiplication",score:0}),evidence(212,now-3*day,{family:"multiplication",score:1})];
 const add=evidence(213,now-3*day,{family:"addition",score:1});
 const result=mastery.deriveMastery([add,...multiply],owner,now).progress;
 assert.equal(result.recommendation.family,"multiplication");
 assert.equal(result.recommendation.action,"review");
 const newFail=evidence(214,now-day/4,{family:"multiplication",score:1});
 assert.equal(mastery.deriveMastery([add,...multiply,newFail],owner,now).progress.recommendation.family,"addition");
});
test("gap status is a bounded owner-scoped aggregate and uses the existing read only",async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-only";
 const now=Date.now(), first=evidence(221,now-4*day,{family:"addition",score:1}),second=evidence(222,now-2*day,{family:"addition",score:0});
 const f=fixture({history:[first,second]});
 const res=await f.progress(), data=await res.json();
 assert.equal(res.status,200);
 assert.equal(f.reads,1);
 assert.equal(f.inserts,0);assert.equal(f.updates,0);
 assert.equal(data.families.find(x=>x.family==="addition").gapEvidence,"repeated_difficulty");
 for(const secret of [owner,first.id,second.id,first.session_id,second.session_id,"settledAt","questions","answers"])assert.ok(!JSON.stringify(data).includes(secret));
 f.setUser("foreign");const foreign=await (await f.progress()).json();
 assert.equal(foreign.families.find(x=>x.family==="addition").gapEvidence,"not_assessed");
});
const reinforcement=load("src/lib/reinforcementPractice.ts");
test("all 180 algebra reinforcement variants are exact, different examples with bounded choices",()=>{
 for(const family of mastery.FAMILIES)for(let variant=0;variant<60;variant++){
   const steps=reinforcement.buildReinforcement(family,variant);
   assert.equal(steps.length,4);
   const first=steps[0].context, second=steps[2].context;
   assert.notEqual(first,second);
   for(const index of [0,2]){
     const q=steps[index].context,answer=steps[index+1].choices[steps[index+1].correct];
     assert.equal(math.equationFamily(q),family);
     assert.equal(grade.gradeExplicitLinearSolve(q,answer)?.completedProblem,true);
     for(const [i,candidate] of steps[index+1].choices.entries()){
       if(i!==steps[index+1].correct)assert.equal(grade.gradeExplicitLinearSolve(q,candidate)?.completedProblem,false);
     }
     const m=q.replace(/\s/g,"").match(/^Solve(-?\d*)[xy]([+-]\d+)?=(-?\d+)\.$/);
     const a=m[1]===""?1:Number(m[1]),b=Number(m[2]??0);
     const next=steps[index].choices[steps[index].correct];
     assert.equal(next,b!==0?`${b>0?"Subtract":"Add"} ${Math.abs(b)} on both sides`:`Divide both sides by ${a}`);
   }
   for(const step of steps){assert.equal(new Set(step.choices).size,3);assert.ok(step.feedback.every(Boolean));}
 }
 for(const [skill,variant] of [["__proto__",0],["unknown",0],["addition",60],["addition",-1],["addition",NaN]])assert.equal(reinforcement.buildReinforcement(skill,variant),null);
});
test("120 applied variants distinguish modeling from calculating and have positive exact solutions",()=>{
 for(let variant=0;variant<60;variant++){
   const models=reinforcement.buildReinforcement("modeling",variant),calc=reinforcement.buildReinforcement("calculation",variant);
   for(let i=0;i<2;i++){
     const model=models[i].choices[models[i].correct],solution=calc[i].choices[calc[i].correct];
     assert.ok(Number(solution)>0);
     assert.ok(calc[i].context.includes(model));
     assert.equal(grade.gradeExplicitLinearSolve("Solve "+model.replace("−","-")+".","x="+solution)?.completedProblem,true);
     assert.equal(new Set(models[i].choices).size,3);
     assert.equal(new Set(calc[i].choices).size,3);
     const values=grade.gradeExplicitLinearSolve("Solve "+model.replace("−","-")+".","x="+(Number(solution)+1));
     assert.equal(values?.completedProblem,false);
     const expectedA=2+(variant+i)%5,expectedRoot=4+(variant+i)%9,expectedB=Math.min(3+(variant+2*i)%7,expectedA*expectedRoot-1);
     assert.equal(Number(solution),expectedRoot);
     assert.equal(model,`${expectedA}x ${i===0?"+":"−"} ${expectedB} = ${i===0?expectedA*expectedRoot+expectedB:expectedA*expectedRoot-expectedB}`);
   }
 }
});
test("local reinforcement is opt-in and does not call APIs, change mastery, or store answers",()=>{
 const source=fs.readFileSync("src/components/ReinforcementPractice.tsx","utf8");
 const lib=fs.readFileSync("src/lib/reinforcementPractice.ts","utf8");
 assert.match(source,/No progress is saved and no mastery credit is awarded/);
 assert.doesNotMatch(source+lib,/fetch\(|localStorage|sessionStorage|supabase|openai/i);
 const review=fs.readFileSync("src/components/DueReview.tsx","utf8");
 assert.match(review,/recommendation&&!refreshNeeded&&!pending&&!result&&recommendation.version/);
 const applied=fs.readFileSync("src/components/AppliedCheck.tsx","utf8");
 assert.match(applied,/!pending&&!refreshNeeded&&summary.status==="completed"/);
});

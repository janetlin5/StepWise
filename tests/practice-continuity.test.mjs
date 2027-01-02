import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pathUtil from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';
const nativeRequire = createRequire(import.meta.url);
function harness(model, options = {}) {
  const cache = new Map();
  const signedIn=options.signedIn!==false;
  const fallbackDb={from(){const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:null,error:null}),insert:async()=>({error:null}),update(){return q},then(resolve){resolve({error:null})}};return q;}};
  function load(path) {
    if (cache.has(path)) return cache.get(path);
    const exports = {};
    cache.set(path, exports);
    const js = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('exports', 'require', js)(exports, id => {
      if (id === 'server-only') return {};
      if (id === 'openai') return { default: class { moderations = { create: async ()=>{options.moderationCalls?.push("moderate");return ({results:[{flagged:false,categories:Object.fromEntries(["harassment","harassment/threatening","hate","hate/threatening","illicit","illicit/violent","self-harm","self-harm/instructions","self-harm/intent","sexual","sexual/minors","violence","violence/graphic"].map(key=>[key,false]))}]})} }; chat = { completions: { create: async input => input.stream ? await model(input) : ({...await model(input),model:input.model,usage:{prompt_tokens:20,completion_tokens:10}}) } }; } };
      if (id === '@/lib/atomicUsage') {
        const actual=load('src/lib/atomicUsage.ts');
        return {...actual,prepareAtomicUsage: async ({models,maxCalls,maxOutputTokens})=>actual.beginUsageScope({maxCalls,maxOutputTokens,policy:{version:'mock',approvalHash:"\\xabababababababababababababababababababababababababababababababab",models:Object.fromEntries(models.map(name=>[name,{maxInputTokens:10000,inputMicrousdPerMillion:1000000,cachedInputMicrousdPerMillion:1000000,outputMicrousdPerMillion:1000000,responseModels:[name]}]))},rpc:async({p_action})=>{options.actions?.push(p_action);return ({client_request_id:'11111111-1111-4111-8111-111111111111',decision:({reserve:options.reserveDecision??'reserved',dispatch:'authorized',record:'recorded',complete:'completed',release:'released',uncertain:'uncertain'})[p_action]})}})};
      }
      if (id === '@/lib/anonymousUsage' && options.guestEnabled) {
        const actual=load('src/lib/atomicUsage.ts');
        return {
          trialIdentity:()=>({attach:(response,used)=>{response.cookies.set('test-trial','signed');return response;}}),
          prepareAnonymousUsage:async ({maxCalls,maxOutputTokens})=>actual.beginUsageScope({
            maxCalls,maxOutputTokens,forcedModel:'guest-mini',
            policy:{version:'mock',approvalHash:"\\xabababababababababababababababababababababababababababababababab",models:{'guest-mini':{maxInputTokens:10000,inputMicrousdPerMillion:1000000,cachedInputMicrousdPerMillion:1000000,outputMicrousdPerMillion:1000000,responseModels:['guest-mini']}}},
            rpc:async({p_action})=>{options.actions?.push(p_action);return {client_request_id:'11111111-1111-4111-8111-111111111111',decision:({reserve:options.reserveDecision??'reserved',dispatch:'authorized',record:'recorded',complete:'completed',release:'released',uncertain:'uncertain'})[p_action],used:1};}
          })
        };
      }
      if (id === '@/lib/usageLimits') return {
        getAuthenticatedUser: async () => signedIn ? { id: 'owner' } : null,
        getBearerToken: () => options.token??(signedIn?"fixture-token":null),
        getTutorEligibility: async () => options.eligible!==false,
        createSupabaseServerClient: () => options.db??fallbackDb,
      };
      if (id === '@/lib/sessionOwnership' && signedIn) return { authorizeSession: async () => '11111111-1111-4111-8111-111111111111' };
      if (id === '@/lib/learningMemory' && signedIn) return {
        ensureLearningSession: async () => ({ sessionId: '11111111-1111-4111-8111-111111111111' }),
        retrieveLearningMemory: async () => ({ profile: load('src/lib/learningProfile.ts').createDefaultLearningProfile(), promptSummary: '' }),
        recordLearningMemoryEvent: async input => options.memoryEvents?.push(input),
      };
      if (id.startsWith('./')) return load(pathUtil.join(pathUtil.dirname(path), `${id}.ts`));
      if (id.startsWith('@/')) return load(`src/${id.slice(2)}.ts`);
      return nativeRequire(id);
    });
    return exports;
  }
  return load('src/app/api/demo-help/route.ts');
}
function request(body, cookie) {
  return new Request('https://example.com/api/demo-help', { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
}
const response = content => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] });

test('two successive generated questions become the exact context for grading', async () => {
  process.env.OPENAI_API_KEY = 'test-only';
  const calls = [];
  const generations = [{ currentProblem: 'Solve 4y + 7 = 19.', firstStepQuestion: 'What should you undo first?' }, { currentProblem: 'Solve 2x + 6 = 20.', firstStepQuestion: 'How can you isolate the variable?' }];
  const route = harness(async input => {
    calls.push(input);
    if (input.messages[0].content.startsWith('Generate one self-contained')) return response(generations.shift());
    throw Error('Explicit linear grading must not invoke the model');
  });
  let active = 'Solve 3x + 5 = 17.';
  for (const [expected, answer] of [['Solve 4y + 7 = 19.', 'y=3'], ['Solve 2x + 6 = 20.', 'x=7']]) {
    const generated = await route.POST(request({ currentProblem: active, message: 'Generate a similar algebra problem.', mode: 'generate_practice' }));
    assert.equal(generated.status, 200);
    const practice = await generated.json();
    active = practice.currentProblem;
    assert.equal(active, expected);
    assert.ok(practice.message.startsWith(active));
    const checked = await route.POST(request({ currentProblem: active, problem: active, message: answer, mode: 'check_work' }));
    assert.equal(checked.status, 200);
    const verdict = await checked.json();
    assert.equal(verdict.answerEvaluation.verdict, 'correct');
    assert.equal(verdict.answerEvaluation.completedProblem, true);
  }
  assert.equal(calls.length, 2);
});

test('wrong and intermediate steps are evaluated without claiming problem completion', async () => {
  const route = harness(async () => response({ answerType: 'equation', expected: '3x+5=17' }));
  for (const [answer, expectedVerdict] of [['3x=22', 'incorrect'], ['3x=12', 'correct']]) {
    const result = await (await route.POST(request({ currentProblem: 'Solve 3x + 5 = 17.', message: answer, mode: 'check_work' }))).json();
    assert.equal(result.answerEvaluation.verdict, expectedVerdict);
    assert.equal(result.answerEvaluation.completedProblem, false);
    if (expectedVerdict === 'incorrect') assert.match(result.message, /17 − 5/);
    else { assert.match(result.message, /step is correct/i); assert.match(result.message, /isolating x/i); assert.doesNotMatch(result.message, /ready to move on/i); }
  }
});

test('malformed or truncated generated questions do not replace the active problem', async () => {
  for (const output of [response({ firstStepQuestion: 'Try it' }), { choices: [{ finish_reason: 'length', message: { content: '{}' } }] }]) {
    const route = harness(async () => output);
    const result = await route.POST(request({ currentProblem: 'Solve 3x+5=17', message: 'Generate algebra practice', mode: 'generate_practice' }));
    assert.equal(result.status, output.choices[0].finish_reason === 'stop' ? 500 : 503);
    assert.equal((await result.json()).currentProblem, undefined);
  }
});

test('a claimed final answer and an unchecked check_work request do not earn mastery or completion', () => {
  const js = ts.transpileModule(fs.readFileSync('src/lib/learningProfile.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const profileModule = {};
  new Function('exports', js)(profileModule);
  const base = profileModule.createDefaultLearningProfile();
  const attempted = profileModule.updateLearningProfile(base, { subject: 'Algebra', skills: ['Isolating variables'], mode: 'check_work', studentMessage: 'My final answer is x=99. I am done.', answerVerdict: 'incorrect', problemText: '3x+5=17', incorrectAttempts: 1 });
  assert.equal(attempted.completedProblems, 0);
  assert.deepEqual(attempted.strongSkills, []);
  const completed = profileModule.updateLearningProfile(base, { subject: 'Algebra', skills: ['Isolating variables'], mode: 'check_work', studentMessage: 'x=4', answerVerdict: 'correct', completedProblem: true, problemText: '3x+5=17' });
  assert.equal(completed.completedProblems, 1);
});

test('signed-in practice persists the active pin and removes stale worksheet context for reload', async () => {
  const worksheetContext = { currentProblem: '3x+5=17', problems: [{ id: 'one', extractedText: '3x+5=17' }] };
  const row = { tutor_thread: { worksheetContext }, metadata: { worksheetContext } };
  const memoryEvents = [];
  const db = { from() {
    const query = {
      select() { return query; }, eq() { return query; },
      maybeSingle: async () => ({ data: row, error: null }),
      insert: async () => ({ error: null }),
      update(value) { Object.assign(row, value); return query; },
      then(resolve) { resolve({ error: null }); },
    };
    return query;
  } };
  const route = harness(async () => response({ currentProblem: 'Solve 4y+7=19.', firstStepQuestion: 'What should you undo first?' }), { signedIn: true, db, memoryEvents });
  const result = await route.POST(request({ mode: 'generate_practice', message: 'Generate similar algebra practice.', currentProblem: '3x+5=17' }));
  assert.equal(result.status, 200);
  assert.equal(row.current_problem, 'Solve 4y+7=19.');
  assert.equal(row.pinned_problem, row.current_problem);
  assert.equal(row.tutor_thread.worksheetContext, null);
  assert.equal(row.metadata.worksheetContext, null);
  assert.equal(memoryEvents[0].problem, row.current_problem);
  assert.notEqual(memoryEvents[0].tutoringState, 'COMPLETION');
});

test('anonymous or budget-denied practice cannot invoke a provider',async()=>{
 let calls=0;
 const model=async()=>{calls++;throw Error('unexpected provider call');};
 const body={mode:'generate_practice',message:'Generate algebra practice',currentProblem:'3x+5=17'};
 assert.equal((await harness(model,{signedIn:false}).POST(request(body))).status,401);
 assert.equal((await harness(model,{reserveDecision:'budget_exceeded'}).POST(request(body))).status,503);
 assert.equal(calls,0);
});

test('guest flags and client age assertions cannot bypass the eligibility gate',async()=>{
 const actions=[];let calls=0;
 const model=async()=>{calls++;throw Error('unexpected provider call');};
 const body={mode:'generate_practice',message:'Generate algebra practice',currentProblem:'3x+5=17',ageBand:'18_plus',eligible:true};
 for(const options of [{signedIn:false,guestEnabled:true,actions},{signedIn:false,guestEnabled:true,token:'invalid'}]) {
   const result=await harness(model,options).POST(request(body));
   assert.equal(result.status,401);assert.equal(result.headers.get('set-cookie'),null);
 }
 const denied=await harness(model,{eligible:false}).POST(request(body));
 assert.equal(denied.status,403);assert.equal(denied.headers.get('cache-control'),'no-store');
 assert.deepEqual(actions,[]);assert.equal(calls,0);
});

test('explicit linear solve uses exact arithmetic and releases unused reservations without provider calls', async () => {
  const actions = [], moderationCalls = [], memoryEvents = [];
  let providerCalls = 0;
  const route = harness(async () => { providerCalls++; throw Error('unexpected provider call'); }, {actions, moderationCalls, memoryEvents});
  const cases = [
    ['Solve 3x + 5 = 17.', 'x=4', 'correct', true],
    ['Solve 3x + 5 = 17.', '3x=12', 'correct', false],
    ['Solve 3x + 5 = 17.', '3x=22', 'incorrect', false],
    ['Solve 3x + 5 = 17.', 'x=99', 'incorrect', false],
    ['Solve for y: -3y + 2 = 4.', 'y=-2/3', 'correct', true],
    ['Solve 2x=1.', 'x=0.5', 'correct', true],
    ['Solve 2x=1.', '1/2=x', 'correct', true],
    ['Solve 2x=1.', 'x=(1/2)', 'correct', true],
    ['Solve 3x+5=17.', 'x=2+2', 'correct', true],
    ['Solve 3x=1.', 'x=0.333', 'incorrect', false],
    ['Solve 6x=2.', 'x=2/6', 'correct', true],
    ['Solve 2x=1.', '-2x=-1', 'correct', false],
    ['Solve 2x=1.', 'x=1/3', 'incorrect', false],
  ];
  for (const [currentProblem,message,verdict,completedProblem] of cases) {
    actions.length=0;
    const r = await route.POST(request({currentProblem,message,mode:'check_work'}));
    assert.equal(r.status,200,currentProblem+' '+message);
    const body = await r.json();
    assert.deepEqual(body.answerEvaluation,{verdict,completedProblem},message);
    assert.equal(body.independentCheckAvailable,completedProblem ? true : undefined);
    assert.deepEqual(actions,['reserve','release']);
    assert.equal(memoryEvents.at(-1).tutoringState,completedProblem?'COMPLETION':'GUIDED');
    if(completedProblem) assert.match(body.message,/satisfies the original equation/);
  }
  assert.equal(providerCalls,0);
  assert.deepEqual(moderationCalls,[]);
});

test('local grading does not bypass authentication, eligibility, budget or privacy safeguards', async () => {
  let calls=0;
  const model=async()=>{calls++;throw Error('unexpected provider call');};
  const body={currentProblem:'Solve 2x=1.',message:'x=0.5',mode:'check_work'};
  for(const [options,status] of [[{signedIn:false},401],[{eligible:false},403],[{reserveDecision:'budget_exceeded'},503]]) {
    assert.equal((await harness(model,options).POST(request(body))).status,status);
  }
  assert.equal((await harness(model).POST(request({...body,message:'x=0.5 learner@example.com'}))).status,400);
  assert.equal(calls,0);
});

test('nonlinear and non-explicit problems retain the metered solver', async () => {
  let calls=0;const actions=[];
  const route=harness(async()=>{calls++;return response({answerType:'equation',expected:'y=x^2'});},{actions});
  const checked=await route.POST(request({currentProblem:'Find the equation of the parabola.',message:'y=x^2',mode:'check_work'}));
  assert.equal(checked.status,200);
  assert.equal((await checked.json()).answerEvaluation.verdict,'correct');
  assert.equal(calls,1);
  assert.deepEqual(actions,['reserve','dispatch','record','complete']);
});

test('explicit linear grader refuses ambiguous, non-linear, mixed-variable and unsupported notation', () => {
  const cache = new Map();
  function load(path) {
    if(cache.has(path))return cache.get(path);
    const out={};cache.set(path,out);
    const js=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    new Function('exports','require',js)(out,id=>load(pathUtil.join(pathUtil.dirname(path),id+'.ts')));
    return out;
  }
  const {gradeExplicitLinearSolve}=load('src/lib/equationGrading.ts');
  for (const [problem,answer] of [
    ['What is x if 2x=1?','x=1/2'],
    ['Solve x^2=4.','x=2'],
    ['Solve x+y=2.','x=1'],
    ['Solve x+y-y=2.','x=2'],
    ['Solve for y: 2x=1.','x=1/2'],
    ['Solve 2x=1.\nSolve 3x=6.','x=1/2'],
    ['Solve 2x=1.','x=1/0'],
    ['Solve 2x=1.','x=0.5 or x=1'],
    ['Solve 2x=1.','y=1/2'],
    ['Solve 2x=1.','x=1/2 and y=2'],
  ]) assert.equal(gradeExplicitLinearSolve(problem,answer),null,problem+' / '+answer);
});

test('current-turn routing distinguishes explanation, practice, hints and real answer submissions', () => {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path);
    const exports = {}; cache.set(path, exports);
    const js = ts.transpileModule(fs.readFileSync(path, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    new Function('exports','require',js)(exports,id=>load(pathUtil.join(pathUtil.dirname(path),id+'.ts')));
    return exports;
  }
  const {inferTutorTurnMode} = load('src/lib/tutorTurnIntent.ts');
  for (const [message, context, expected] of [
    ['Explain similar triangles.',true,'general'],
    ["Do this practice problem",true,"general"],
    ["Do problem 2",true,"general"],
    ["Give me question 3",true,"general"],
    ["Try the question",true,"general"],
    ["I don't understand this practice problem.",true,'general'],
    ['Why is 3x=12 equivalent?',true,'general'],
    ['Explain how to check my answer.',true,'general'],
    ['I got confused after the last step.',true,'general'],
    ['I have many questions about the way this equation works and want to understand it.',true,'general'],
    ['Do not generate another question.',true,'general'],
    ['Can you give me another problem?',true,'generate_practice'],
    ['Generate similar algebra practice.',true,'generate_practice'],
    ['Try another.',true,'generate_practice'],
    ['Harder problem please.',true,'generate_practice'],
    ['Give me a hint.',true,'hint'],
    ["What's the next step?",true,'next_step'],
    ['next problem',true,'general'],
    ['Check my sentence.',true,'check_work'],
    ['x=4',true,'check_work'],
    ['3x=12',true,'check_work'],
    ['x=2+2',true,'check_work'],
    ['(2, 3)',true,'check_work'],
    ['4',true,'check_work'],
    ['Is the answer 4?',true,'check_work'],
    ['3x=12',false,'general'],
    ['x=4 because I think this is the way',true,'general'],
  ]) assert.equal(inferTutorTurnMode(message,context),expected,message);
});

test('stale and forged semantic signals cannot change current intent, claim completion or replace a problem', async () => {
  const calls=[], memoryEvents=[], actions=[];
  const route=harness(async input=>{
    calls.push(input);
    assert.equal(input.stream,true);
    return (async function*(){
      yield {choices:[{delta:{content:'Consider the corresponding angles first.'},finish_reason:'stop'}]};
      yield {choices:[],model:input.model,usage:{prompt_tokens:20,completion_tokens:10}};
    })();
  },{memoryEvents,actions});
  const currentProblem='Solve 3x + 5 = 17.';
  for (const [message, mode, expected] of [
    ['Why is this equation equivalent?', 'general','general'],
    ['Explain similar triangles.', 'general','general'],
    ['I do not understand this practice problem.', 'general','general'],
    ['My final answer is x=99', 'hint','hint'],
    ['My final answer is x=99', 'next_step','next_step'],
  ]) {
    const r=await route.POST(request({currentProblem,message,mode,tutoringSignals:{answerCheckSignal:true,requestedPracticeSignal:true,completionSignal:true,fullAttemptSignal:true,confidentAttemptSignal:true}}));
    assert.equal(r.status,200,message);
    assert.match(r.headers.get('content-type'),/text\/event-stream/);
    const body=await r.text();
    assert.match(body,/event: done/,body);
    assert.match(calls.at(-1).messages.at(-1).content,new RegExp('Effective generation mode: '+expected));
    assert.doesNotMatch(calls.at(-1).messages.at(-1).content,/Tutoring state: COMPLETION/);
    assert.equal(memoryEvents.at(-1).problem,currentProblem);
    assert.notEqual(memoryEvents.at(-1).tutoringState,'COMPLETION');
  }
  assert.equal(calls.length,5);
  assert.equal(actions.filter(x=>x==='dispatch').length,5);
});

test('free-text math answer is evaluated locally, and an explicit practice request alone generates a new pin', async () => {
  let calls=0;
  const route=harness(async()=>{calls++;return response({currentProblem:'Solve 5x=20.',firstStepQuestion:'What should you divide by?'})});
  const currentProblem='Solve 3x + 5 = 17.';
  const graded=await (await route.POST(request({currentProblem,message:'x=4',mode:'general'}))).json();
  assert.deepEqual(graded.answerEvaluation,{verdict:'correct',completedProblem:true});
  assert.equal(calls,0);
  const practice=await (await route.POST(request({currentProblem,message:'Can you give me another problem?',mode:'general'}))).json();
  assert.equal(practice.currentProblem,'Solve 5x=20.');
  assert.equal(calls,1);
});

test('worksheet navigation advances once and keeps the same worksheet, with unique labels rather than equation digits', async () => {
  let calls=0; const memoryEvents=[], actions=[];
  const row={tutor_thread:{},metadata:{}};
  const db={from(){const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:row,error:null}),insert:async()=>({error:null}),update(v){Object.assign(row,v);return q},then(resolve){resolve({error:null})}};return q;}};
  const route=harness(async input=>{
    calls++;
    return (async function*(){
      yield {choices:[{delta:{content:'Start by isolating the variable.'},finish_reason:'stop'}]};
      yield {choices:[],model:input.model,usage:{prompt_tokens:20,completion_tokens:10}};
    })();
  },{db,memoryEvents,actions});
  const problems=[
    {id:'one',label:'Problem 1',extractedText:'Solve 2x=6.'},
    {id:'two',label:'Problem 2',extractedText:'Solve 3y=9.'},
    {id:'three',label:'Problem 3',extractedText:'Solve 7x=21.'},
  ];
  let currentProblem=problems[0].extractedText;
  let worksheetContext={currentProblem,problems};
  async function navigate(message,expected){
    const result=await route.POST(request({currentProblem,message,mode:'general',worksheetContext}));
    assert.equal(result.status,200);
    const stream=await result.text();
    assert.match(stream,/event: done/,stream);
    const meta=JSON.parse(stream.match(/event: meta\ndata: (.+)/)[1]);
    assert.equal(meta.activeWorksheetProblem,expected);
    assert.equal(row.current_problem,expected);
    assert.equal(row.tutor_thread.worksheetContext.currentProblem,expected);
    assert.equal(memoryEvents.at(-1).problem,expected);
    currentProblem=expected;
    worksheetContext={...worksheetContext,currentProblem};
  }
  await navigate('Next problem',problems[1].extractedText);
  await navigate('Next problem',problems[2].extractedText);
  // At the end and for a missing label, do not grade another question, spend, or change the pin.
  for (const message of ['Next problem','Check my answer for problem 7: x=3']) {
    const answer=await (await route.POST(request({currentProblem,message,worksheetContext}))).json();
    assert.match(answer.message,/couldn’t identify/);
    assert.equal(answer.activeWorksheetProblem,undefined);
    assert.equal(row.current_problem,problems[2].extractedText);
  }
  await navigate('Do problem 2',problems[1].extractedText);
  assert.equal(calls,3);
  assert.equal(actions.filter(x=>x==='dispatch').length,3);
});

test('short numeric or explicitly submitted sentence is not mistaken for a missing attempt', async () => {
  let calls=0;
  const route=harness(async()=>{calls++;return response({verdict:'correct',explanation:'Your answer matches the problem.',correctPieces:[],incorrectPieces:[],confidence:1,nextAction:''})});
  for (const [currentProblem,message] of [
    ['Calculate 2+2.','4'],
    ['English grammar: Write a sentence using the present tense.','Check my sentence: I like math.'],
  ]) {
    const result=await route.POST(request({currentProblem,message,mode:'general'}));
    assert.equal(result.status,200);
    assert.equal((await result.json()).answerEvaluation?.verdict,'correct');
  }
  assert.equal(calls,2);
});

test('observed linear error is turn-scoped; no paid calls or recurring misconception writes', async () => {
  const actions=[], moderationCalls=[], memoryEvents=[], messages=[];
  let calls=0;
  const db={from(table){
    const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:null,error:null}),
      insert:async rows=>{if(table==='conversation_messages') messages.push(...rows);return {error:null}},
      update(){return q},then(resolve){resolve({error:null})}};
    return q;
  }};
  const route=harness(async()=>{calls++;throw Error('unexpected paid call')},{actions,moderationCalls,memoryEvents,db});
  for(const [message,code,verdict] of [['3x=22','constant_same_direction','incorrect'],['x=99',undefined,'incorrect'],['x=4',undefined,'correct']]){
    actions.length=0;
    const r=await route.POST(request({currentProblem:'Solve 3x+5=17.',message,mode:'check_work',observedError:'coefficient_multiplied'}));
    assert.equal(r.status,200);
    const body=await r.json();
    assert.deepEqual(body.answerEvaluation,{verdict,completedProblem:verdict==='correct'});
    assert.deepEqual(actions,['reserve','release']);
    assert.deepEqual(memoryEvents.at(-1).mistakePatterns,[]);
    assert.equal(messages.at(-1).metadata.answerEvaluation.observedError,code);
    if(code) assert.match(body.message,/same direction/);
  }
  assert.equal(calls,0);
  assert.deepEqual(moderationCalls,[]);
});

test('targeted practice requires explicit selection, locally revalidates the submitted error, and pins only the new exercise', async () => {
  const actions=[], memoryEvents=[], moderationCalls=[], messages=[];
  let providerCalls=0;
  const row={};
  const db={from(table){
    const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:row,error:null}),
      insert:async rows=>{if(table==='conversation_messages')messages.push(...rows);return {error:null}},
      update(value){Object.assign(row,value);return q},then(resolve){resolve({error:null})}};
    return q;
  }};
  const route=harness(async()=>{providerCalls++;throw Error('unexpected provider call')},{actions,memoryEvents,moderationCalls,db});
  const source='Solve 3x+5=17.';
  const attempt='3x=22';
  const check=await route.POST(request({currentProblem:source,message:attempt,mode:'check_work'}));
  assert.equal(check.status,200);
  const result=await check.json();
  assert.deepEqual(result.remediationOffer,{focus:'Balancing both sides',sourceProblem:source});
  assert.equal(result.currentProblem,undefined);
  assert.equal(row.current_problem,source);
  assert.deepEqual(actions,['reserve','release']);
  const before=memoryEvents.length;
  actions.length=0;
  const selected=await route.POST(request({currentProblem:source,message:'Try targeted practice.',mode:'generate_practice',remediationAttempt:attempt,observedError:'coefficient_multiplied'}));
  assert.equal(selected.status,200);
  const next=await selected.json();
  assert.equal(next.targetedPractice,true);
  assert.match(next.currentProblem,/^Solve x [+-] \d+ = -?\d+\.$/);
  assert.equal(next.answerEvaluation,undefined);
  assert.equal(row.current_problem,next.currentProblem);
  assert.equal(row.pinned_problem,next.currentProblem);
  assert.equal(row.metadata.worksheetContext,null);
  assert.equal(memoryEvents.length,before,'opening practice is not performance evidence');
  assert.deepEqual(actions,['reserve','release']);
  actions.length=0;
  const stale=await route.POST(request({currentProblem:source,message:'Try targeted practice.',mode:'generate_practice',remediationAttempt:attempt}));
  assert.equal(stale.status,400);
  assert.deepEqual(actions,[]);
  assert.equal(row.pinned_problem,next.currentProblem);
  // The generated question is checked against the new pin, not source.
  // Compute independently from the public prompt, never from a hidden answer field.
  const m=next.currentProblem.match(/^Solve x ([+-]) (\d+) = (-?\d+)\.$/);
  const solution=Number(m[3])-(m[1]==='+'?1:-1)*Number(m[2]);
  actions.length=0;
  const checked=await route.POST(request({currentProblem:next.currentProblem,message:'x='+solution,mode:'check_work'}));
  assert.equal(checked.status,200);
  assert.deepEqual((await checked.json()).answerEvaluation,{verdict:'correct',completedProblem:true});
  assert.deepEqual(actions,['reserve','release']);
  assert.equal(providerCalls,0);
  assert.deepEqual(moderationCalls,[]);
});

test('invalid, fabricated, ambiguous, or unsafe targeted requests never fall back to paid practice', async () => {
  const actions=[]; let calls=0;
  const model=async()=>{calls++;throw Error('unexpected paid call')};
  const body={currentProblem:'Solve 3x+5=17.',message:'Try targeted practice.',mode:'generate_practice',remediationAttempt:'3x=22'};
  const db={from(){const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:{pinned_problem:body.currentProblem},error:null})};return q;}};
  for(const [patch,status] of [
    [{remediationAttempt:'x=4'},400],
    [{remediationAttempt:'x=99'},400],
    [{remediationAttempt:'3x=22; x=4'},400],
    [{remediationAttempt:'3x=22 student@example.com'},400],
    [{remediationAttempt:123},400],
    [{remediationAttempt:''},400],
    [{remediationAttempt:'3x=22',mode:'check_work'},400],
    [{remediationAttempt:'3x=22',message:'generate a new problem'},400],
    [{remediationAttempt:'x=2',currentProblem:'Solve 2x+2=4.'},400],
    [{remediationAttempt:'x=2',currentProblem:'Solve x^2=4.'},400],
    [{worksheetContext:{currentProblem:'3x+5=17',problems:[{id:'one',label:'1',extractedText:'3x+5=17'}]}},400],
  ]) {
    const r=await harness(model,{actions,db}).POST(request({...body,...patch}));
    assert.equal(r.status,status,JSON.stringify(patch));
  }
  for(const [options,status] of [[{signedIn:false},401],[{eligible:false},403],[{reserveDecision:'budget_exceeded'},503]]){
    const r=await harness(model,{...options,actions,db}).POST(request(body));
    assert.equal(r.status,status);
  }
  assert.equal(calls,0);
  assert.deepEqual(actions,['reserve'],'only the budget-denied valid request attempts reservation');
});

test('practice offers never change the pin on an unknown, correct or ambiguous step, and context read failures deny selection',async()=>{
  const actions=[];let calls=0;
  const model=async()=>{calls++;throw Error('unexpected paid call')};
  const route=harness(model,{actions});
  for(const message of ['x=4','x=99','3x=12']){
    const r=await route.POST(request({currentProblem:'Solve 3x+5=17.',message,mode:'check_work'}));
    assert.equal(r.status,200);
    const data=await r.json();
    assert.equal(data.remediationOffer,undefined);
    assert.equal(data.currentProblem,undefined);
  }
  const db={from(){const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:null,error:{message:'fixture error'}})};return q;}};
  actions.length=0;
  const r=await harness(model,{actions,db}).POST(request({currentProblem:'Solve 3x+5=17.',message:'Try targeted practice.',mode:'generate_practice',remediationAttempt:'3x=22'}));
  assert.equal(r.status,503);
  assert.deepEqual(actions,[]);
  assert.equal(calls,0);
});

test('explicit parallel example uses exact owned pin, releases reservation and creates no mastery evidence', async () => {
  process.env.OPENAI_API_KEY = 'test-only';
  const actions=[], moderationCalls=[], memoryEvents=[];
  const body={currentProblem:'Solve 3x + 5 = 17.', message:'Show me a similar example before I try this one.', mode:'hint', hintLevel:'similar_example'};
  const db={from(){const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:{pinned_problem:body.currentProblem},error:null}),insert:async()=>({error:null}),update(){return q},then(resolve){resolve({error:null})}};return q;}};
  let calls=0;
  const model=async()=>{calls++;throw Error('unexpected paid call')};
  const r=await harness(model,{db,actions,moderationCalls,memoryEvents}).POST(request(body));
  assert.equal(r.status,200);
  const result=await r.json();
  assert.equal(result.guidedExample,true);
  assert.match(result.message,/separate example/);
  assert.doesNotMatch(result.message,/x\s*=\s*4/);
  assert.equal(result.answerEvaluation,undefined);
  assert.equal(result.independentCheckAvailable,undefined);
  assert.deepEqual(actions,['reserve','release']);
  assert.deepEqual(moderationCalls,[]);
  assert.deepEqual(memoryEvents,[]);
  assert.equal(calls,0);
  for(const [options,status] of [[{signedIn:false},401],[{eligible:false},403],[{reserveDecision:'budget_exceeded'},503]]){
    const blocked=await harness(model,{db,...options}).POST(request(body));
    assert.equal(blocked.status,status);
  }
  assert.equal(calls,0);
});

test('unverified pin and non-exact action retain normal guarded routing',async()=>{
  process.env.OPENAI_API_KEY='test-only';
  const body={currentProblem:'Solve 3x + 5 = 17.',message:'Show me a similar example before I try this one.',mode:'hint',hintLevel:'similar_example'};
  const actions=[], calls=[];
  const model=async input=>{
    calls.push(input);
    return (async function*(){
      yield {choices:[{delta:{content:'Consider a simpler equation first.'},finish_reason:'stop'}]};
      yield {choices:[],model:input.model,usage:{prompt_tokens:20,completion_tokens:10}};
    })();
  };
  const db={from(){const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:{pinned_problem:body.currentProblem},error:null}),insert:async()=>({error:null}),update(){return q},then(resolve){resolve({error:null})}};return q;}};
  for(const [options,patch] of [[{},{}],[{db},{message:body.message+' My current thought is: subtract 5.'}]]){
    const r=await harness(model,{...options,actions}).POST(request({...body,...patch}));
    assert.match(r.headers.get('content-type'),/text\/event-stream/);
    assert.match(await r.text(),/event: done/);
  }
  assert.equal(calls.length,2);
  assert.ok(actions.includes('dispatch'));
});

test('owned session reexplanation rotates bounded strategy, honors explicit preference and never grants completion',async()=>{
  process.env.OPENAI_API_KEY='test-only';
  const currentProblem='Solve 3x + 5 = 17.';
  const row={pinned_problem:currentProblem,tutor_thread:{supportStrategy:{version:'support-v1',strategy:'concept'}},metadata:{}};
  const calls=[],actions=[],memoryEvents=[],owners=[];
  const db={from(){const q={select(){return q},eq(k,v){if(k==='user_id')owners.push(v);return q},maybeSingle:async()=>({data:row,error:null}),insert:async()=>({error:null}),update(value){Object.assign(row,value);return q},then(resolve){resolve({error:null})}};return q;}};
  const route=harness(async input=>{
    calls.push(input);
    return (async function*(){
      yield {choices:[{delta:{content:'Consider a smaller piece of the equation.'},finish_reason:'stop'}]};
      yield {choices:[],model:input.model,usage:{prompt_tokens:20,completion_tokens:10}};
    })();
  },{db,actions,memoryEvents});
  const body={currentProblem,message:'Explain this a different way.',mode:'general',sessionId:'11111111-1111-4111-8111-111111111111'};
  for(const [strategy,pattern] of [['parallel_example',/short parallel worked example/],['visual_model',/text-based representation/],['micro_step',/one smaller substep/],['concept',/specific idea in plain language/]]){
    const result=await route.POST(request(body));
    assert.equal(result.status,200);
    assert.match(await result.text(),/event: done/);
    assert.deepEqual(row.tutor_thread.supportStrategy,{version:'support-v1',strategy});
    assert.match(calls.at(-1).messages.at(-1).content,pattern);
  }
  const visual=await route.POST(request({...body,mode:'hint',hintLevel:'visual_model',message:'Show a visual explanation.'}));
  assert.match(await visual.text(),/event: done/);
  assert.equal(row.tutor_thread.supportStrategy.strategy,'visual_model');
  assert.match(calls.at(-1).messages.at(-1).content,/Visual explanation: use an accurate text-based/);
  const newProblem=await route.POST(request({...body,currentProblem:'Solve 2x + 1 = 9.'}));
  assert.match(await newProblem.text(),/event: done/);
  assert.equal(row.tutor_thread.supportStrategy.strategy,'parallel_example');
  assert.ok(owners.length>0 && owners.every(owner=>owner==='owner'));
  assert.ok(memoryEvents.every(event=>event.tutoringState!=='COMPLETION' && event.completedProblem!==true));
  const count=calls.length,actionCount=actions.length;
  const bad=await route.POST(request({...body,mode:'hint',hintLevel:'__proto__'}));
  assert.equal(bad.status,400);
  assert.equal(calls.length,count);
  assert.equal(actions.length,actionCount);
  assert.equal(calls.length,6);
});

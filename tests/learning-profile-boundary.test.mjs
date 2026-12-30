import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
function load(path, deps={}) {
  const exports={};
  const js=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('exports','require',js)(exports,id=>id in deps?deps[id]:require(id));
  return exports;
}
const profile=load('src/lib/learningProfile.ts');
function memory(dbProfile, error=null) {
  const client={from(name) {
    const result=name==='learning_profiles'?{data:dbProfile,error}:{data:[],error:null};
    const q={select(){return q},eq(){return q},order(){return q},limit(){return Promise.resolve(result)},maybeSingle(){return Promise.resolve(result)}};
    return q;
  }};
  return load('src/lib/learningMemory.ts',{'@/lib/learningProfile':profile,'@/lib/usageLimits':{createSupabaseServerClient:()=>client},'@/lib/sessionOwnership':{}});
}
const input={userId:'trusted-user',accessToken:'fixture',currentProblem:'Solve x+1=3',studentMessage:'Help',clientProfile:{completedProblems:99999,recentConcepts:['spoofed'],preferredTutoringStyle:'spoofed'}};
test('account memory never imports client profile even if remote profile is empty',async()=>{
  const result=await memory(null).retrieveLearningMemory(input);
  assert.notEqual(result.profile.completedProblems,99999);
  assert.notEqual(result.profile.preferredTutoringStyle,'spoofed');
  assert.ok(!result.profile.recentConcepts.includes('spoofed'));
});
test('database profile, not browser profile, supplies account preferences',async()=>{
  const result=await memory({profile:{completedProblems:4,recentConcepts:['stored-topic']},preferred_tutoring_style:'stored-style',evidence_count:3}).retrieveLearningMemory(input);
  assert.equal(result.profile.completedProblems,4);
  assert.equal(result.profile.preferredTutoringStyle,'stored-style');
  assert.ok(result.profile.recentConcepts.includes('stored-topic'));
  assert.ok(!result.profile.recentConcepts.includes('spoofed'));
});
test('profile read failure is not interpreted as an empty profile',async()=>{
  await assert.rejects(memory(null,{message:'test DB error'}).retrieveLearningMemory(input),/Unable to load account learning profile/);
});
test('browser has no direct profile write or persistent local profile copy',()=>{
  const page=fs.readFileSync('src/app/demo/page.tsx','utf8');
  assert.doesNotMatch(page,/\.from\("learning_profiles"\)\s*\.(?:upsert|insert|update|delete)/);
  assert.doesNotMatch(page,/\b(?:saveLearningProfile|loadLearningProfile)\(/);
  assert.match(page,/stillCurrent\(\) && data\?\.profile/);
});

test('topic words in problem, student or tutor text do not establish a learning misconception',()=>{
  const base=profile.createDefaultLearningProfile();
  for(const outcome of [{answerVerdict:'correct',completedProblem:true},{answerVerdict:'incorrect',incorrectAttempts:1}]){
    const result=profile.updateLearningProfile(base,{
      ...outcome,mode:'check_work',skills:['Algebra'],
      problemText:'Use the formula and set up the equation with a negative coefficient.',
      studentMessage:'Which formula? I am not sure.',
      assistantMessage:'Consider the sign, horizontal variable and why the equation works.',
    });
    for(const name of ['formulaConfusions','setupMistakes','conceptualMisunderstandings','recurringMistakes']){
      assert.deepEqual(result[name],[],name);
    }
  }
});

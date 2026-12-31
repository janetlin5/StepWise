import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarizeSyntheticPilot,syntheticFixture} from '../tools/pilot-evaluation.mjs';
import {forms} from '../tools/pilot-forms.mjs';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {createRequire} from 'node:module';
const nativeRequire=createRequire(import.meta.url);
function load(entry){
  const cache=new Map();
  function read(file){
    if(cache.has(file))return cache.get(file);
    const ex={};cache.set(file,ex);
    new Function('exports','require',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(ex,id=>id.startsWith('@/')?read('src/'+id.slice(2)+'.ts'):id.startsWith('./')?read(path.join(path.dirname(file),id+'.ts')):nativeRequire(id));
    return ex;
  }
  return read(entry);
}
test('baseline, immediate, delayed and complete-pair denominators are distinct; no launch or efficacy claim',()=>{
  const r=summarizeSyntheticPilot(syntheticFixture());
  assert.deepEqual(r.missing,{baseline:0,postAmongBaseline:1,delayedAmongBaseline:2,delayedAmongPost:1});
  assert.equal(r.retentionCompletionPercent,90.9);
  assert.equal(r.immediate.medianTotalChangePoints,30);
  assert.equal(r.delayed.medianTotalChangePoints,20);
  assert.deepEqual(r.immediate.totalDirection,{improved:11,unchanged:0,declined:0});
  assert.equal(r.provisionalCombinedCriteriaMet,true);
  assert.equal(r.launchAuthorized,false);
  assert.equal(r.efficacyEstablished,false);
  assert.equal(r.disposition,'synthetic-criteria-met-review-required');
});
test('immediate gain is insufficient when delayed retention collapses',()=>{
  const f=syntheticFixture();
  f.participants.forEach(p=>{if(p.delayed)Object.assign(p.delayed,{equations:2,models:1,calculations:0});});
  const r=summarizeSyntheticPilot(f);
  assert.equal(r.syntheticLearningCriteriaMet,true);
  assert.equal(r.provisionalCombinedCriteriaMet,false);
  assert.ok(r.reviewFlags.includes('delayed-gain-insufficient'));
  assert.ok(r.reviewFlags.includes('post-to-delayed-decline'));
});
test('survivorship and missing follow-up are not silently treated as improvement',()=>{
  const f=syntheticFixture();
  f.participants.forEach((p,i)=>{
    p.post=i<9?{form:p.sequence[1],day:7,equations:i<5?6:3,models:i<5?2:1,calculations:i<5?2:1}:null;
    p.delayed=null;
  });
  const r=summarizeSyntheticPilot(f);
  assert.equal(r.syntheticLearningCriteriaMet,true);
  assert.equal(r.provisionalCombinedCriteriaMet,false);
  assert.deepEqual(r.missingOutcomeBounds.immediate,{lowerMedianChangePoints:0,upperMedianChangePoints:50});
  assert.ok(r.reviewFlags.includes('immediate-sensitive-to-missingness'));
  assert.equal(r.delayed,null);
  assert.ok(r.reviewFlags.includes('delayed-completion-insufficient'));
  assert.equal(r.retentionCompletionPercent,0);
});
test('aggregate improvement cannot disguise declining modeling performance',()=>{
  const f=syntheticFixture();
  f.participants.forEach(p=>{p.baseline.models=2;if(p.post)Object.assign(p.post,{equations:6,models:1,calculations:2});});
  const r=summarizeSyntheticPilot(f);
  assert.ok(r.immediate.medianTotalChangePoints>0);
  assert.equal(r.immediate.medianByComponentPoints.models,-50);
  assert.equal(r.immediate.componentDirection.models.declined,11);
  assert.ok(r.reviewFlags.includes('immediate-component-decline'));
  assert.equal(r.provisionalCombinedCriteriaMet,false);
});
test('small samples suppress distributions and bound estimates; no optimistic decision',()=>{
  const f=syntheticFixture();f.participants=f.participants.slice(0,4);
  const r=summarizeSyntheticPilot(f);
  assert.equal(r.immediate,null);
  assert.equal(r.delayed,null);
  assert.equal(r.missingOutcomeBounds.immediate,null);
  assert.equal(r.provisionalCombinedCriteriaMet,false);
  assert.doesNotMatch(JSON.stringify(r),/SYN-\d/);
});
test('ceiling and incomplete post/delayed overlap require explicit review',()=>{
  const f=syntheticFixture();
  Object.assign(f.participants[0].baseline,{equations:6,models:2,calculations:2});
  f.participants.forEach((p,i)=>{if(i>=8)p.post=null;if(i<4)p.delayed=null;else p.delayed={form:p.sequence[2],day:14,equations:5,models:2,calculations:2};});
  const r=summarizeSyntheticPilot(f);
  assert.ok(r.reviewFlags.includes('paired-retention-insufficient'));
  assert.ok(r.reviewFlags.includes('immediate-baseline-ceiling-present'));
  assert.equal(r.retentionPairCount,4);
  assert.equal(r.changeAfterPost,null);
  assert.equal(r.provisionalCombinedCriteriaMet,false);
});
test('applied form scoring calibration separates original model, numerical answer and unsupported notation',()=>{
  const {originalModelMatches}=load('src/lib/equationGrading.ts');
  const {scoreTransfer}=load('src/lib/transferCheck.ts');
  for(const form of Object.values(forms)){
    const items=form.applied.map(q=>({...q,unit:'dollars'}));
    const correct=items.map(q=>({model:q.model,answer:String(q.answer)}));
    assert.deepEqual(scoreTransfer(items,correct),[{modelCorrect:true,answerCorrect:true},{modelCorrect:true,answerCorrect:true}]);
    const swapped=items.map(q=>({model:q.model.split('=').reverse().join('='),answer:String(q.answer+1)}));
    assert.deepEqual(scoreTransfer(items,swapped),[{modelCorrect:true,answerCorrect:false},{modelCorrect:true,answerCorrect:false}]);
    const shortcut=items.map(q=>({model:'x='+q.answer,answer:String(q.answer)}));
    assert.deepEqual(scoreTransfer(items,shortcut),[{modelCorrect:false,answerCorrect:true},{modelCorrect:false,answerCorrect:true}]);
    for(const q of items){
      assert.equal(originalModelMatches(q.model,'x='+q.answer),false);
      assert.equal(originalModelMatches(q.model,'sqrt(x)=3'),null);
    }
    assert.equal(scoreTransfer(items,[correct[0],{model:'sqrt(x)=3',answer:'3'}]),null);
  }
});
test('offline answer keys and outcome harness are not imported by learner-facing source',()=>{
  function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);}
  for(const file of walk('src').filter(p=>/\.[cm]?[jt]sx?$/.test(p)))assert.doesNotMatch(fs.readFileSync(file,'utf8'),/pilot-(?:forms|evaluation)/,file);
});

import {rehearsePilotExperience} from '../tools/pilot-experience.mjs';
test('high return and guided activity do not imply independent learning',()=>{
  const r=rehearsePilotExperience('highActivityLowIndependence');
  assert.equal(r.measures.returnAmongActivatedPercent,90.9);
  assert.equal(r.measures.independentPassAmongActivatedPercent,9.1);
  assert.equal(r.measures.meanHintsPerAssistanceSession,5.5);
  assert.ok(r.observations.includes('guided-completion-exceeds-independent-participation'));
  assert.equal(r.efficacyEstablished,false);
  assert.equal(r.launchAuthorized,false);
});
test('activation, return, first independent participation and pass have explicit denominators',()=>{
  const r=rehearsePilotExperience('usabilityFriction');
  assert.equal(r.measures.activationAmongInvitedPercent,41.7);
  assert.equal(r.measures.returnAmongActivatedPercent,40);
  assert.equal(r.measures.independentPassAmongAttemptedPercent,66.7);
  assert.equal(r.measures.independentPassAmongActivatedPercent,40);
  assert.ok(r.observations.includes('usability-blockers-observed'));
  const empty=rehearsePilotExperience('noActivation');
  assert.equal(empty.measures.returnAmongActivatedPercent,null);
  assert.equal(empty.measures.independentPassAmongAttemptedPercent,null);
  assert.equal(empty.measures.meanHintsPerAssistanceSession,null);
});
test('critical incident supersedes favorable experience metrics and rejects arbitrary inputs',()=>{
  const r=rehearsePilotExperience('safetyStop');
  assert.equal(r.disposition,'stop-and-review');
  assert.equal(r.launchAuthorized,false);
  for(const invalid of ['__proto__','constructor','student@example.invalid',{},null])assert.throws(()=>rehearsePilotExperience(invalid));
});

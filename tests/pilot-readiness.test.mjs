import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessReadiness, controls } from '../tools/pilot-readiness.mjs';
import { summarizeSyntheticPilot, syntheticFixture } from '../tools/pilot-evaluation.mjs';
import { forms } from '../tools/pilot-forms.mjs';
const sha='a'.repeat(40), day='2026-12-31';
const manifest=JSON.parse(readFileSync('ops/pilot-readiness.json','utf8'));
test('versioned pilot checklist remains blocked and cannot authorize launch',()=>{
  const report=assessReadiness(manifest,sha,day);
  assert.equal(report.blockers.length,controls.length);
  assert.equal(report.readyForOwnerReview,false);
  assert.equal(report.launchAuthorized,false);
});
test('readiness rejects missing and duplicate controls and stale or mismatched evidence',()=>{
  for(const bad of [{controls:manifest.controls.slice(1)},{controls:manifest.controls.map(()=>manifest.controls[0])}])
    assert.throws(()=>assessReadiness(bad,sha,day));
  const record={controls:controls.map(id=>({id,status:'verified',candidate:sha,reviewedOn:day,expiresOn:'2027-01-01',evidence:'EV-SYNTHETIC'}))};
  assert.equal(assessReadiness(record,sha,day).readyForOwnerReview,true);
  assert.equal(assessReadiness(record,sha,day).launchAuthorized,false);
  assert.equal(assessReadiness(record,'b'.repeat(40),day).blockers.length,controls.length);
  assert.equal(assessReadiness(record,sha,'2027-01-02').blockers.length,controls.length);
  record.controls[0].reviewedOn='2026-02-30';
  assert.equal(assessReadiness(record,sha,day).blockers.length,1);
});
test('synthetic paired improvement and delayed retention count denominators separately',()=>{
  const result=summarizeSyntheticPilot(syntheticFixture());
  assert.equal(result.enrolled,12); assert.equal(result.pairedCount,11); assert.equal(result.delayedCount,10);
  assert.equal(result.immediate.medianTotalChangePoints,30);
  assert.equal(result.delayed.medianTotalChangePoints,20);
  assert.equal(result.changeAfterPost.medianTotalChangePoints,-10);
  assert.equal(result.syntheticLearningCriteriaMet,true); assert.equal(result.launchAuthorized,false);
  assert.doesNotMatch(JSON.stringify(result),/SYN-\d/);
});
test('small samples, missing responses and zero improvement never imply evidence',()=>{
  const fixture=syntheticFixture(); fixture.participants=fixture.participants.slice(0,4);
  assert.equal(summarizeSyntheticPilot(fixture).immediate,null);
  assert.equal(summarizeSyntheticPilot(fixture).syntheticLearningCriteriaMet,false);
  fixture.participants=[];
  assert.equal(summarizeSyntheticPilot(fixture).baselineCompletionPercent,null);
  const noGain=syntheticFixture(); noGain.participants.forEach(p=>{if(p.post)Object.assign(p.post,{equations:3,models:1,calculations:1});});
  assert.equal(summarizeSyntheticPilot(noGain).syntheticLearningCriteriaMet,false);
});
test('evaluation rejects non-synthetic identifiers, extras, duplicate IDs, wrong forms, scores and timing',()=>{
  const mutations=[
    f=>f.mode='real', f=>f.participants[0].email='x@example.invalid', f=>f.participants[0].id='student',
    f=>f.participants[1].id=f.participants[0].id, f=>f.participants[0].sequence='ABCX',
    f=>f.participants[0].post.form='A', f=>f.participants[0].post.day=9,
    f=>f.participants[0].post.equations=7, f=>f.participants[0].baseline=null,
    f=>f.participants[0].delayed.models=0.5, f=>f.participants[0].post.prompt='private'
  ];
  for(const mutate of mutations){const f=syntheticFixture(); mutate(f); assert.throws(()=>summarizeSyntheticPilot(f));}
});
test('all assessment keys satisfy unique linear equations with matched construct counts',()=>{
  // Independent exact arithmetic for the limited, reviewed form grammar.
  function check(prompt,answer){
    const [left,right]=prompt.split(' = '); assert.ok(left&&right);
    const match=/^(?:(\d*)x(?: ([+-]) (\d+))?|x \/ (\d+))$/.exec(left);
    assert.ok(match,prompt);
    const value=match[4]?answer/Number(match[4]):Number(match[1]||1)*answer+(match[2]==='-'?-1:1)*Number(match[3]||0);
    assert.equal(value,Number(right),prompt);
  }
  const unique=new Set();
  for(const f of Object.values(forms)){
    assert.equal(f.equations.length,6); assert.equal(f.applied.length,2);
    for(const q of f.equations){check(q.prompt,q.answer); assert.ok(!unique.has(q.prompt)); unique.add(q.prompt);}
    for(const q of f.applied){check(q.model,q.answer); assert.ok(q.prompt.includes('Let x')); assert.ok(!unique.has(q.model)); unique.add(q.model);}
  }
});

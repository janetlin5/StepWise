import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {assessPilotBudget,syntheticBudget,syntheticCostPerOutcome,routeLimits} from '../tools/pilot-budget.mjs';
test('planning uses full call ceilings, integer microdollars and contingency, never permits dispatch',()=>{
  const report=assessPilotBudget(syntheticBudget());
  assert.equal(report.reservationPerTutorMicrousd,38400);
  assert.equal(report.reservationPerUploadMicrousd,110000);
  assert.equal(report.generationReservationTotalMicrousd,11520000);
  assert.equal(report.contingencyMicrousd,2880000);
  assert.equal(report.plannedMicrousd,14400000);
  assert.equal(report.plannedFitsCap,true);
  assert.equal(report.pricesVerified,false);
  assert.equal(report.providerCallsAuthorized,false);
  assert.equal(report.launchAuthorized,false);
  assert.equal(report.completeProviderSpendBound,false);
});
test('mixed workloads and one microdollar rounding are conservative; over-cap plans fail',()=>{
  const c=syntheticBudget();c.tutorRequests=1;c.uploadRequests=1;c.capMicrousd=1;
  c.rates.tutor={maxInputTokens:1,inputMicrousdPerMillion:1,outputMicrousdPerMillion:1};
  const r=assessPilotBudget(c);
  assert.equal(r.reservationPerTutorMicrousd,3);
  assert.equal(r.generationReservationTotalMicrousd,110003);
  assert.equal(r.contingencyMicrousd,27501);
  assert.equal(r.plannedFitsCap,false);
});
test('strict planner rejects missing prices, unsafe integers, zero requests, secrets or authorization fields',()=>{
  for(const mutate of [
    c=>delete c.rates.tutor.outputMicrousdPerMillion,c=>c.rates.tutor.maxInputTokens=1.5,
    c=>c.capMicrousd=Infinity,c=>c.tutorRequests=-1,c=>c.contingencyPercent=-1,
    c=>{c.tutorRequests=0;c.uploadRequests=0;},c=>c.apiKey='fixture',c=>c.mode='production',
    c=>c.rates.upload.inputMicrousdPerMillion=0,c=>c.launchAuthorized=true,
  ]){const c=syntheticBudget();mutate(c);assert.throws(()=>assessPilotBudget(c));}
});
test('cost per outcome is unavailable for zero outcomes or unresolved/unreconciled spend',()=>{
  const input={mode:'synthetic-only',settledMicrousd:100,unresolvedMicrousd:0,eligibleIndependentPasses:3,reconciled:true};
  assert.equal(syntheticCostPerOutcome(input).costPerObservedIndependentPassMicrousd,34);
  for(const patch of [{eligibleIndependentPasses:0},{unresolvedMicrousd:1},{reconciled:false}])
    assert.equal(syntheticCostPerOutcome({...input,...patch}).costPerObservedIndependentPassMicrousd,null);
  assert.throws(()=>syntheticCostPerOutcome({...input,mode:'real'}));
});
test('planning route ceilings stay synchronized with the actual metering path',()=>{
  for(const [name,file] of [['tutor','demo-help'],['upload','analyze-homework']]){
    const src=fs.readFileSync('src/app/api/'+file+'/route.ts','utf8');
    const matches=[...src.matchAll(/maxCalls:(\d+),maxOutputTokens:(\d+)/g)];
    assert.equal(matches.length,1);
    assert.deepEqual(matches[0].slice(1).map(Number),[routeLimits[name].calls,routeLimits[name].output]);
  }
});

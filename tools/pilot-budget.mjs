// Offline planning only; no credentials, provider calls, real learner records or mutations.
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
export const routeLimits=Object.freeze({
  tutor:Object.freeze({calls:3,output:700}),
  upload:Object.freeze({calls:2,output:3000}),
});
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const require=(ok)=>{if(!ok)throw Error('Invalid offline pilot budget');};
const perMillion=1000000n;
const ceilDiv=(a,b)=>(a+b-1n)/b;
const safe=n=>{require(n<=BigInt(Number.MAX_SAFE_INTEGER));return Number(n);};
function perRequest(rate,limit){
  // Same upward rounding, no cache discount, full input ceiling, all subcalls.
  return BigInt(limit.calls)*ceilDiv(BigInt(rate.maxInputTokens)*BigInt(rate.inputMicrousdPerMillion)+BigInt(limit.output)*BigInt(rate.outputMicrousdPerMillion),perMillion);
}
export function assessPilotBudget(config){
  require(exact(config,['mode','rates','tutorRequests','uploadRequests','capMicrousd','contingencyPercent'])&&config.mode==='synthetic-planning-only');
  require(exact(config.rates,['tutor','upload'])&&integer(config.tutorRequests,0,10000)&&integer(config.uploadRequests,0,10000)&&config.tutorRequests+config.uploadRequests>0&&integer(config.capMicrousd,1,1000000000000)&&integer(config.contingencyPercent,0,100));
  for(const r of Object.values(config.rates)){
    require(exact(r,['maxInputTokens','inputMicrousdPerMillion','outputMicrousdPerMillion'])&&integer(r.maxInputTokens,1,10000000)&&integer(r.inputMicrousdPerMillion,1,1000000000000)&&integer(r.outputMicrousdPerMillion,1,1000000000000));
  }
  const tutor=perRequest(config.rates.tutor,routeLimits.tutor);
  const upload=perRequest(config.rates.upload,routeLimits.upload);
  // Runtime meter rejects estimates over its bound. Include the largest of
  // text/vision authorized models in the upload rate, or use conservative
  // component-wise maxima when ceilings/rates differ.
  require(tutor<=1000000000000n&&upload<=1000000000000n);
  const requests=BigInt(config.tutorRequests)*tutor+BigInt(config.uploadRequests)*upload;
  const contingency=ceilDiv(requests*BigInt(config.contingencyPercent),100n);
  const planned=requests+contingency;
  return {mode:config.mode,launchAuthorized:false,pricesVerified:false,providerCallsAuthorized:false,
    reservationPerTutorMicrousd:safe(tutor),reservationPerUploadMicrousd:safe(upload),
    generationReservationTotalMicrousd:safe(requests),contingencyMicrousd:safe(contingency),
    plannedMicrousd:safe(planned),capMicrousd:config.capMicrousd,
    plannedFitsCap:planned<=BigInt(config.capMicrousd),
    // Unmeasured or separate provider costs prevent a true total-expenditure guarantee.
    completeProviderSpendBound:false, disposition:planned<=BigInt(config.capMicrousd)?'review-required':'plan-exceeds-cap'};
}
export function syntheticCostPerOutcome(input){
  require(exact(input,['mode','settledMicrousd','unresolvedMicrousd','eligibleIndependentPasses','reconciled'])&&input.mode==='synthetic-only'&&integer(input.settledMicrousd,0,1000000000000)&&integer(input.unresolvedMicrousd,0,1000000000000)&&integer(input.eligibleIndependentPasses,0,10000)&&typeof input.reconciled==='boolean');
  const complete=input.reconciled&&input.unresolvedMicrousd===0;
  return {mode:input.mode,efficacyEstablished:false,settledMicrousd:input.settledMicrousd,
    unresolvedMicrousd:input.unresolvedMicrousd,eligibleIndependentPasses:input.eligibleIndependentPasses,
    costPerObservedIndependentPassMicrousd:complete&&input.eligibleIndependentPasses>0?safe(ceilDiv(BigInt(input.settledMicrousd),BigInt(input.eligibleIndependentPasses))):null,
    disposition:complete?'synthetic-review-required':'reconcile-before-reporting'};
}
export const syntheticBudget=()=>({mode:'synthetic-planning-only',
  rates:{tutor:{maxInputTokens:10000,inputMicrousdPerMillion:1000000,outputMicrousdPerMillion:4000000},
    upload:{maxInputTokens:20000,inputMicrousdPerMillion:2000000,outputMicrousdPerMillion:5000000}},
  tutorRequests:300,uploadRequests:0,capMicrousd:15000000,contingencyPercent:25});
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [flag,file,...rest]=process.argv.slice(2);
    require(rest.length===0&&((flag==='--self-test'&&!file)||(flag==='--plan'&&file)));
    const report=assessPilotBudget(flag==='--self-test'?syntheticBudget():JSON.parse(readFileSync(file,'utf8')));
    console.log(JSON.stringify(report,null,2));if(!report.plannedFitsCap)process.exitCode=1;
  }catch{console.error('Offline budget review refused. Use a synthetic planning fixture with explicit rates and request counts.');process.exitCode=1;}
}

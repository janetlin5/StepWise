// Synthetic-only, offline evaluation. No learner data, network or credentials.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const sequences = Object.freeze(['ABC','BCA','CAB']);
const fields = ['equations','models','calculations'];
const limits = [6,2,2];
const stages = ['baseline','post','delayed'];
const windows = [[0,0],[6,8],[12,16]];
const exact = (o, keys) => o !== null && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o,k));
const require = (condition, message) => { if (!condition) throw new Error(message); };
const rate = (n,d) => d ? Math.round(n/d*1000)/10 : null;
const median = xs => { const a = [...xs].sort((x,y)=>x-y); return a.length ? (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2 : null; };
const total = s => fields.reduce((n,k)=>n+s[k],0);
const MIN_PAIRS = 5;
const round = n => Math.round(n*10)/10;

// These are exploratory review thresholds, not validated efficacy targets.
export const provisionalCriteria = Object.freeze({
  enrolled:10, baselineCompletion:80, pairedCompletion:70,
  delayedCompletion:70, retentionCompletion:70,
  immediateGain:10, delayedGain:10, retainedChange:-10,
});

// For missing follow-ups, bound the median change across ALL baseline
// completers under the actual score range. These are bounds, not imputations.
function missingOutcomeBounds(baseline, stage) {
  if (baseline.length < MIN_PAIRS) return null;
  const changes = missing => baseline.map(r =>
    ((r[stage] ? total(r[stage]) : missing)-total(r.baseline))*10);
  return { lowerMedianChangePoints:median(changes(0)), upperMedianChangePoints:median(changes(10)) };
}
function signCounts(values) {
  return {improved:values.filter(n=>n>0).length, unchanged:values.filter(n=>n===0).length, declined:values.filter(n=>n<0).length};
}

export function summarizeSyntheticPilot(input) {
  require(exact(input,['mode','participants']) && input.mode === 'synthetic-only' &&
    Array.isArray(input.participants) && input.participants.length <= 30, 'Invalid synthetic dataset');
  const rows = input.participants;
  const ids = new Set();
  rows.forEach((r,i) => {
    require(exact(r,['id','sequence',...stages]) && typeof r.id === 'string' && /^SYN-[0-9]{3}$/.test(r.id) &&
      !ids.has(r.id) && r.sequence === sequences[i%3], 'Invalid synthetic roster or assignment');
    ids.add(r.id);
    stages.forEach((stage,j) => {
      const s = r[stage]; if (s === null) return;
      require(exact(s,['form','day',...fields]) && s.form === r.sequence[j] &&
        Number.isInteger(s.day) && s.day >= windows[j][0] && s.day <= windows[j][1] &&
        fields.every((k,kIndex)=>Number.isInteger(s[k]) && s[k]>=0 && s[k]<=limits[kIndex]), 'Invalid synthetic score or timing');
      require(j===0 || r.baseline!==null, 'Follow-up without baseline');
    });
  });
  const baseline = rows.filter(r=>r.baseline);
  const paired = baseline.filter(r=>r.post);
  const delayed = baseline.filter(r=>r.delayed);
  const retention = paired.filter(r=>r.delayed);
  const measure = (group,first,last) => {
    if(group.length < MIN_PAIRS) return null;
    return {
      medianTotalChangePoints: median(group.map(r=>(total(r[last])-total(r[first]))*10)),
      medianByComponentPoints: Object.fromEntries(fields.map((k,i)=>[k,
        round(median(group.map(r=>(r[last][k]-r[first][k])*100/limits[i])))])),
      totalDirection: signCounts(group.map(r=>total(r[last])-total(r[first]))),
      componentDirection: Object.fromEntries(fields.map(k=>[k,signCounts(group.map(r=>r[last][k]-r[first][k]))])),
      baselineCeilingCount: group.filter(r=>total(r[first])===10).length,
    };
  };
  const baselineCompletion = rate(baseline.length,rows.length);
  const pairedCompletion = rate(paired.length,baseline.length);
  const gain = measure(paired,'baseline','post');
  const delayedGain = measure(delayed,'baseline','delayed');
  const retained = measure(retention,'post','delayed');
  const delayedCompletion = rate(delayed.length,baseline.length);
  const retentionCompletion = rate(retention.length,paired.length);
  const immediateBounds = missingOutcomeBounds(baseline,'post');
  const delayedBounds = missingOutcomeBounds(baseline,'delayed');
  // Preserve the original immediate-only indicator for existing readers,
  // but never use it as the combined readiness decision.
  const immediateCriteriaMet = rows.length>=provisionalCriteria.enrolled &&
    baselineCompletion>=provisionalCriteria.baselineCompletion &&
    pairedCompletion>=provisionalCriteria.pairedCompletion &&
    gain!==null && gain.medianTotalChangePoints>=provisionalCriteria.immediateGain;
  const reviewFlags=[];
  if(!immediateCriteriaMet) reviewFlags.push('immediate-criteria-not-met');
  if(delayedCompletion===null || delayedCompletion<provisionalCriteria.delayedCompletion) reviewFlags.push('delayed-completion-insufficient');
  if(retentionCompletion===null || retentionCompletion<provisionalCriteria.retentionCompletion) reviewFlags.push('paired-retention-insufficient');
  if(!delayedGain || delayedGain.medianTotalChangePoints<provisionalCriteria.delayedGain) reviewFlags.push('delayed-gain-insufficient');
  if(!retained || retained.medianTotalChangePoints<provisionalCriteria.retainedChange) reviewFlags.push('post-to-delayed-decline');
  for(const [label,measure] of [['immediate',gain],['delayed',delayedGain]]) {
    if(measure && Object.values(measure.medianByComponentPoints).some(x=>x<0)) reviewFlags.push(label+'-component-decline');
    if(measure && measure.baselineCeilingCount>0) reviewFlags.push(label+'-baseline-ceiling-present');
  }
  if(!immediateBounds || immediateBounds.lowerMedianChangePoints<provisionalCriteria.immediateGain) reviewFlags.push('immediate-sensitive-to-missingness');
  if(!delayedBounds || delayedBounds.lowerMedianChangePoints<provisionalCriteria.delayedGain) reviewFlags.push('delayed-sensitive-to-missingness');
  return {mode:'synthetic-only', reportVersion:'pilot-evaluation-v2', launchAuthorized:false, efficacyEstablished:false, enrolled:rows.length,
    baselineCount:baseline.length, pairedCount:paired.length, delayedCount:delayed.length, retentionPairCount:retention.length,
    baselineCompletionPercent:baselineCompletion, pairedCompletionPercent:pairedCompletion,
    delayedCompletionPercent:delayedCompletion, retentionCompletionPercent:retentionCompletion,
    missing:{baseline:rows.length-baseline.length, postAmongBaseline:baseline.length-paired.length,
      delayedAmongBaseline:baseline.length-delayed.length, delayedAmongPost:paired.length-retention.length},
    immediate:gain, delayed:delayedGain, changeAfterPost:retained,
    missingOutcomeBounds:{immediate:immediateBounds,delayed:delayedBounds},
    syntheticLearningCriteriaMet:immediateCriteriaMet,
    provisionalCombinedCriteriaMet:reviewFlags.length===0,
    reviewFlags, disposition:reviewFlags.length?'review-required':'synthetic-criteria-met-review-required'};
}

export function syntheticFixture() {
  return {mode:'synthetic-only',participants:Array.from({length:12},(_,i)=>{
    const sequence=sequences[i%3];
    return {id:'SYN-'+String(i+1).padStart(3,'0'),sequence,
      baseline:{form:sequence[0],day:0,equations:3,models:1,calculations:1},
      post:i===11?null:{form:sequence[1],day:7,equations:5,models:2,calculations:1},
      delayed:i>=10?null:{form:sequence[2],day:14,equations:4,models:2,calculations:1}};
  })};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const [flag,file,...rest]=process.argv.slice(2);
    require(rest.length===0 && ((flag==='--self-test'&&!file)||(flag==='--synthetic'&&file)), 'Use --self-test or --synthetic <synthetic JSON>');
    console.log(JSON.stringify(summarizeSyntheticPilot(flag==='--self-test'?syntheticFixture():JSON.parse(readFileSync(file,'utf8'))),null,2));
  } catch { console.error('Synthetic evaluation refused: invalid input or invocation.'); process.exitCode=1; }
}

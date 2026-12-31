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
    if(group.length < 5) return null;
    return {
      medianTotalChangePoints: median(group.map(r=>(total(r[last])-total(r[first]))*10)),
      medianByComponentPoints: Object.fromEntries(fields.map((k,i)=>[k,
        Math.round(median(group.map(r=>(r[last][k]-r[first][k])*100/limits[i]))*10)/10])),
    };
  };
  const baselineCompletion = rate(baseline.length,rows.length);
  const pairedCompletion = rate(paired.length,baseline.length);
  const gain = measure(paired,'baseline','post');
  return {mode:'synthetic-only', launchAuthorized:false, enrolled:rows.length,
    baselineCount:baseline.length, pairedCount:paired.length, delayedCount:delayed.length, retentionPairCount:retention.length,
    baselineCompletionPercent:baselineCompletion, pairedCompletionPercent:pairedCompletion,
    delayedCompletionPercent:rate(delayed.length,baseline.length), immediate:gain,
    delayed:measure(delayed,'baseline','delayed'), changeAfterPost:measure(retention,'post','delayed'),
    syntheticLearningCriteriaMet:rows.length>=10 && baselineCompletion>=80 && pairedCompletion>=70 &&
      gain!==null && gain.medianTotalChangePoints>=10};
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

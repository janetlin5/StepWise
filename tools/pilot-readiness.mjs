// Evidence checklist only. Never changes configuration or authorizes launch.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export const controls = Object.freeze([
  'candidate-regression','staging-isolation','operator-mfa','approved-verification-methods',
  'privacy-consent-retention','adult-and-teen-separation','synthetic-enrollment-lifecycle',
  'authenticated-api-and-safety','current-backup-restore','monitoring-and-stop-drill',
  'approved-pilot-budget','evaluation-protocol-review','owner-release-approval'
]);
export function assessReadiness(record, candidate, today) {
  const validDate = d => typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d+'T00:00:00Z')) && new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  if(typeof candidate!=='string'||!/^[a-f0-9]{40}$/.test(candidate)||!validDate(today)||
    !record||Object.keys(record).length!==1||!Array.isArray(record.controls)||
    record.controls.length!==controls.length||new Set(record.controls.map(x=>x?.id)).size!==controls.length||
    record.controls.some(x=>!controls.includes(x?.id))) throw new Error('Invalid readiness record');
  const blockers=[];
  for(const id of controls){
    const c=record.controls.find(x=>x.id===id);
    if(c.status==='blocked' && Object.keys(c).length===3 && typeof c.reason==='string' && c.reason.trim()) {
      blockers.push({id,reason:c.reason}); continue;
    }
    if(c.status!=='verified'||Object.keys(c).length!==6||c.candidate!==candidate||
      !validDate(c.reviewedOn)||!validDate(c.expiresOn)||c.reviewedOn>today||c.expiresOn<today||
      c.expiresOn<c.reviewedOn||typeof c.evidence!=='string'||!/^EV-[A-Z0-9-]{4,60}$/.test(c.evidence)){
      blockers.push({id,reason:'Missing, invalid, stale or mismatched evidence reference'});
    }
  }
  return {launchAuthorized:false,readyForOwnerReview:blockers.length===0,blockers,
    note:'Evidence references require independent human verification; this report cannot authorize enrollment.'};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [file,candidate,...extra]=process.argv.slice(2);
    if(!file||!candidate||extra.length)throw new Error('Invalid arguments');
    const result=assessReadiness(JSON.parse(readFileSync(file,'utf8')),candidate,new Date().toISOString().slice(0,10));
    console.log(JSON.stringify(result,null,2)); if(!result.readyForOwnerReview)process.exitCode=1;
  }catch{console.error('Readiness review refused: invalid manifest or arguments.');process.exitCode=1;}
}

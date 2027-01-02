// Server-derived, versioned practice evidence. No model or profile estimates.
import { CHECK_PASSED, CHECK_REVIEW, CHECK_VERSION, EVIDENCE_VERSION, CHECK_TTL_MS, checkpointId, type EquationFamily, type CheckDifficulty } from "./independentCheck";
import { REVIEW_VERSION, REVIEW_PASSED, REVIEW_RETRY, reviewId, isErrorPattern, ERROR_LABELS, type ErrorPattern } from "./reviewCheck";
import { recommendPractice, type PracticeRecommendation } from "./practicePath";
import type { TransferSummary } from "./transferCheck";
import type { SupabaseClient } from "@supabase/supabase-js";

const DAY = 86_400_000;
export const EVIDENCE_WINDOW = 30 * DAY;
export const REVIEW_INTERVAL = 7 * DAY;
export const MAX_EVIDENCE_ROWS = 120;
export const FAMILIES: EquationFamily[] = ["addition", "multiplication", "two_step"];
export const FAMILY_LABELS: Record<EquationFamily,string> = {
  addition: "One-step addition and subtraction",
  multiplication: "One-step multiplication and division",
  two_step: "Two-step linear equations",
};
export type EvidenceStatus = "not_yet_checked" | "building" | "review_needed" | "consistent" | "review_due";
export type GapEvidence = "not_assessed" | "recent_difficulty" | "repeated_difficulty" | "recovery_observed" | "no_current_difficulty";
export type FamilyProgress = {
  family: EquationFamily; label: string; status: EvidenceStatus; spacedPasses: number; nextDifficulty: CheckDifficulty;
  reviewDue:boolean; daysUntilReview:number|null; reviewKind:"retention"|"recovery"|null;
  gapEvidence:GapEvidence; reviewFocus:string|null; lastReview:"passed"|"recovery_passed"|"practice_needed"|null;
};
export type MasteryProgress = { families: FamilyProgress[]; legacyChecks: number; recommendation: PracticeRecommendation|null; transfer?:TransferSummary };
export type EvidenceRow = { id: string; session_id: string|null; signal_type: string; created_at: string; metadata: unknown };
export type ReviewAnchor={id:string;sessionId:string;family:EquationFamily;dueAt:number;kind:"retention"|"recovery";focus?:ErrorPattern};
const isFamily = (v:unknown):v is EquationFamily => FAMILIES.includes(v as EquationFamily);
const isDifficulty = (v:unknown):v is CheckDifficulty => v==="standard"||v==="challenge";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function deriveMastery(rows: EvidenceRow[], userId: string, now: number): {progress:MasteryProgress;anchors:ReviewAnchor[]}|null {
  if(rows.length>MAX_EVIDENCE_ROWS||!Number.isFinite(now))return null;
  const seen=new Set<string>();
  const evidence: {family:EquationFamily; score:number; time:number; id:string; sessionId:string; review:boolean;kind?:"retention"|"recovery";focus?:ErrorPattern;error?:ErrorPattern}[]=[];
  let legacyChecks=0;
  for(const row of rows){
    if(!row.session_id||seen.has(row.id))continue;
    const meta=row.metadata as {version?:unknown;score?:unknown;family?:unknown;difficulty?:unknown;settledAt?:unknown;anchorId?:unknown;kind?:unknown;focus?:unknown;observedError?:unknown}|null;
    const review=meta?.version===REVIEW_VERSION;
    if(review){
      if(!isFamily(meta.family)||typeof meta.anchorId!=="string"||!uuid.test(meta.anchorId)||row.id!==reviewId(userId,meta.family,meta.anchorId))continue;
    }else if(row.id!==checkpointId(userId,row.session_id))continue;
    const strict=review||meta?.version===EVIDENCE_VERSION;
    const start=Date.parse(row.created_at);
    if(!Number.isFinite(start)||start>now){if(strict)return null;continue;}
    if(start<now-EVIDENCE_WINDOW)continue;
    if(!meta||typeof meta.score!=="number"||![0,1,2].includes(meta.score)||
       row.signal_type!==(review?(meta.score===2?REVIEW_PASSED:REVIEW_RETRY):(meta.score===2?CHECK_PASSED:CHECK_REVIEW))){if(strict)return null;continue;}
    if(meta.version===CHECK_VERSION){seen.add(row.id);legacyChecks++;continue;}
    if(!strict)continue;
    if(!isFamily(meta.family)||(!review&&!isDifficulty(meta.difficulty))||typeof meta.settledAt!=="string"||
       (review&&meta.kind!=="retention"&&meta.kind!=="recovery")||
       (meta.focus!==undefined&&!isErrorPattern(meta.focus))||(meta.observedError!==undefined&&!isErrorPattern(meta.observedError)))return null;
    const time=Date.parse(meta.settledAt);
    if(!Number.isFinite(time)||time<start||time>start+CHECK_TTL_MS||time>now)return null;
    if(time<now-EVIDENCE_WINDOW)continue;
    seen.add(row.id);
    evidence.push({family:meta.family,score:meta.score,time,id:row.id,sessionId:row.session_id,review,
      kind:review?meta.kind as "retention"|"recovery":undefined,focus:isErrorPattern(meta.focus)?meta.focus:undefined,error:isErrorPattern(meta.observedError)?meta.observedError:undefined});
  }
  const anchors:ReviewAnchor[]=[];
  const families=FAMILIES.map((family):FamilyProgress=>{
    // Equal timestamps: process review last for a failed result (conservative).
    const items=evidence.filter(e=>e.family===family).sort((a,b)=>a.time-b.time||b.score-a.score||a.id.localeCompare(b.id));
    let spacedPasses=0,lastPass=-Infinity,lastOutcome:typeof items[number]|undefined;
    // Only distinct, spaced, scored independent tutoring checks establish
    // repeated difficulty. Reviews may demonstrate recovery, but a chain of
    // reviews attached to the same session cannot manufacture recurrence.
    let firstFailedCheck: {sessionId:string;time:number}|undefined;
    let repeatedDifficulty=false, priorDifficulty=false, recovered=false;
    let needsReview=false, lastReview:FamilyProgress["lastReview"]=null, recoveryFocus:ErrorPattern|undefined;
    for(const item of items){
      lastOutcome=item;
      if(item.review)lastReview=item.score===2?(item.kind==="recovery"?"recovery_passed":"passed"):"practice_needed";
      if(item.score!==2){
        spacedPasses=0;lastPass=-Infinity;needsReview=true;
        priorDifficulty=true;recovered=false;
        if(!item.review){
          if(!firstFailedCheck) firstFailedCheck={sessionId:item.sessionId,time:item.time};
          else if(item.sessionId!==firstFailedCheck.sessionId&&item.time-firstFailedCheck.time>=DAY) repeatedDifficulty=true;
        }
        recoveryFocus=item.error??(item.review?item.focus:undefined);
        continue;
      }
      // Direct reviews refresh evidence but cannot replace distinct tutoring sessions.
      if(!item.review&&item.time-lastPass>=DAY){spacedPasses++;lastPass=item.time;}
      // A later perfect score demonstrates recovery on that check only.
      // Failed outcomes sort last at equal timestamps, so ties cannot erase difficulty.
      if(priorDifficulty) recovered=true;
      firstFailedCheck=undefined;repeatedDifficulty=false;
      needsReview=false;recoveryFocus=undefined;
    }
    // A retry waits 24 hours. Successful initial checks and recovery checks
    // wait seven days; a successful retention review extends to fourteen.
    const interval=lastOutcome?.score!==2?DAY:lastOutcome.review&&lastOutcome.kind==="retention"?14*DAY:REVIEW_INTERVAL;
    const dueAt=lastOutcome?lastOutcome.time+interval:null;
    const reviewDue=dueAt!==null&&now>=dueAt;
    const reviewKind=lastOutcome?(lastOutcome.score===2?"retention":"recovery"):null;
    if(lastOutcome&&dueAt!==null&&reviewKind)anchors.push({id:lastOutcome.id,sessionId:lastOutcome.sessionId,family,dueAt,kind:reviewKind,focus:recoveryFocus});
    const consistent=spacedPasses>=3&&!needsReview&&!reviewDue;
    const status:EvidenceStatus=!lastOutcome?"not_yet_checked":needsReview?"review_needed":reviewDue?"review_due":consistent?"consistent":"building";
    const gapEvidence:GapEvidence=!lastOutcome?"not_assessed":needsReview
      ?repeatedDifficulty?"repeated_difficulty":"recent_difficulty"
      :recovered?"recovery_observed":"no_current_difficulty";
    return {family,label:FAMILY_LABELS[family],status,gapEvidence,spacedPasses,nextDifficulty:consistent?"challenge":"standard",
      reviewDue,daysUntilReview:dueAt===null?null:Math.max(0,Math.ceil((dueAt-now)/DAY)),reviewKind,
      reviewFocus:recoveryFocus?ERROR_LABELS[recoveryFocus]:null,lastReview};
  });
  const recommendation=recommendPractice(families,anchors.find(a=>a.family==="two_step"&&a.kind==="recovery")?.focus,now);
  return {progress:{families,legacyChecks,recommendation},anchors};
}
export function summarizeMastery(rows:EvidenceRow[],userId:string,now:number):MasteryProgress|null{
  return deriveMastery(rows,userId,now)?.progress??null;
}
export async function readMasteryState(db:SupabaseClient,userId:string,now=Date.now()){
  const { data,error }=await db.from("learning_signals")
    .select("id,session_id,signal_type,created_at,metadata")
    .eq("user_id",userId)
    .in("signal_type",[CHECK_PASSED,CHECK_REVIEW,REVIEW_PASSED,REVIEW_RETRY])
    .gte("created_at",new Date(now-EVIDENCE_WINDOW).toISOString())
    .order("created_at",{ascending:false}).order("id",{ascending:false})
    .limit(MAX_EVIDENCE_ROWS+1).abortSignal(AbortSignal.timeout(4000));
  if(error||!Array.isArray(data))return null;
  return deriveMastery(data,userId,now);
}
export async function readMasteryProgress(db:SupabaseClient,userId:string,now=Date.now()):Promise<MasteryProgress|null>{
  return (await readMasteryState(db,userId,now))?.progress??null;
}

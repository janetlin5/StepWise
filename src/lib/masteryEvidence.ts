// Server-derived, versioned practice evidence. No model or profile estimates.
import { CHECK_PASSED, CHECK_REVIEW, CHECK_VERSION, EVIDENCE_VERSION, CHECK_TTL_MS, checkpointId, type EquationFamily, type CheckDifficulty } from "./independentCheck";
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
export type FamilyProgress = {
  family: EquationFamily; label: string; status: EvidenceStatus;
  spacedPasses: number; nextDifficulty: CheckDifficulty;
};
export type MasteryProgress = { families: FamilyProgress[]; legacyChecks: number };
type EvidenceRow = { id: string; session_id: string|null; signal_type: string; created_at: string; metadata: unknown };
const isFamily = (v:unknown):v is EquationFamily => FAMILIES.includes(v as EquationFamily);
const isDifficulty = (v:unknown):v is CheckDifficulty => v==="standard"||v==="challenge";

export function summarizeMastery(rows: EvidenceRow[], userId: string, now: number): MasteryProgress | null {
  // A truncated or corrupt result cannot justify promotion. No misleading partial totals.
  if(rows.length>MAX_EVIDENCE_ROWS||!Number.isFinite(now))return null;
  const seen=new Set<string>();
  const evidence: {family:EquationFamily; difficulty:CheckDifficulty; score:number; time:number; id:string}[]=[];
  let legacyChecks=0;
  for(const row of rows){
    if(!row.session_id||row.id!==checkpointId(userId,row.session_id)||seen.has(row.session_id))continue;
    const meta=row.metadata as {version?:unknown;score?:unknown;family?:unknown;difficulty?:unknown;settledAt?:unknown}|null;
    const start=Date.parse(row.created_at);
    if(!Number.isFinite(start)||start>now){if(meta?.version===EVIDENCE_VERSION)return null;continue;}
    if(start<now-EVIDENCE_WINDOW)continue;
    if(!meta||typeof meta.score!=="number"||![0,1,2].includes(meta.score)||
       row.signal_type!==(meta.score===2?CHECK_PASSED:CHECK_REVIEW)){if(meta?.version===EVIDENCE_VERSION)return null;continue;}
    if(meta.version===CHECK_VERSION){seen.add(row.session_id);legacyChecks++;continue;}
    if(meta.version!==EVIDENCE_VERSION)continue;
    if(!isFamily(meta.family)||!isDifficulty(meta.difficulty)||typeof meta.settledAt!=="string")return null;
    const time=Date.parse(meta.settledAt);
    if(!Number.isFinite(time)||time<start||time>start+CHECK_TTL_MS||time>now)return null;
    if(time<now-EVIDENCE_WINDOW)continue;
    seen.add(row.session_id);
    evidence.push({family:meta.family,difficulty:meta.difficulty,score:meta.score,time,id:row.id});
  }
  const families=FAMILIES.map((family):FamilyProgress=>{
    // Equal timestamps: process review last so ambiguous order cannot favor promotion.
    const items=evidence.filter(e=>e.family===family)
      .sort((a,b)=>a.time-b.time||b.score-a.score||a.id.localeCompare(b.id));
    let spacedPasses=0, lastPass=-Infinity, lastOutcome:typeof items[number]|undefined;
    let needsReview=false;
    for(const item of items){
      lastOutcome=item;
      if(item.score!==2){
        spacedPasses=0;lastPass=-Infinity;needsReview=true;
        continue;
      }
      // At most one credited pass per rolling 24h, across distinct sessions.
      if(item.time-lastPass>=DAY){spacedPasses++;lastPass=item.time;}
      needsReview=false;
    }
    const reviewDue=Boolean(lastOutcome&&lastOutcome.score===2&&now-lastOutcome.time>=REVIEW_INTERVAL);
    const consistent=spacedPasses>=3&&!needsReview&&!reviewDue;
    const status:EvidenceStatus=!lastOutcome?"not_yet_checked":needsReview?"review_needed":reviewDue?"review_due":consistent?"consistent":"building";
    return {family,label:FAMILY_LABELS[family],status,spacedPasses,nextDifficulty:consistent?"challenge":"standard"};
  });
  return {families,legacyChecks};
}

// Bounded query against the existing owner/date index. Exclude unfinished checks
// and never return raw rows, answer text, prompts, IDs, or timestamps to clients.
export async function readMasteryProgress(db:SupabaseClient,userId:string,now=Date.now()):Promise<MasteryProgress|null>{
  const { data,error }=await db.from("learning_signals")
    .select("id,session_id,signal_type,created_at,metadata")
    .eq("user_id",userId)
    .in("signal_type",[CHECK_PASSED,CHECK_REVIEW])
    .gte("created_at",new Date(now-EVIDENCE_WINDOW).toISOString())
    .order("created_at",{ascending:false}).order("id",{ascending:false})
    .limit(MAX_EVIDENCE_ROWS+1).abortSignal(AbortSignal.timeout(4000));
  if(error||!Array.isArray(data))return null;
  return summarizeMastery(data,userId,now);
}

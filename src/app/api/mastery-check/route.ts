import { ApiInputError, readJsonObject, isAllowedRequestOrigin } from "@/lib/apiSecurity";
import { preflightRequest, admitVerifiedAccount } from "@/lib/requestAdmission";
import { paidAiAllowed } from "@/lib/deploymentIsolation";
import { createSupabaseServerClient, getAuthenticatedUser, getBearerToken, getTutorEligibility } from "@/lib/usageLimits";
import { containsDirectIdentifier, hasExplicitDistress, tutorRequestNotice, PRIVACY_NOTICE, DISTRESS_NOTICE } from "@/lib/studentSafety";
import { CHECK_VERSION, EVIDENCE_VERSION, equationFamily, CHECK_TYPES, CHECK_PENDING, CHECK_PASSED, CHECK_REVIEW, CHECK_TTL_MS, checkpointId, sourceFingerprint, eligibleSource, generateIndependentQuestions, scoreIndependentQuestions } from "@/lib/independentCheck";

import { observedReviewError } from "@/lib/reviewCheck";
import { eligibleTransferAnchor } from "@/lib/transferCheck";
import { readTransferSummary } from "@/lib/transferState";
import { readMasteryState,readMasteryProgress } from "@/lib/masteryEvidence";

export const dynamic = "force-dynamic";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json=(body:object,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const unavailable=()=>json({message:"Independent practice is temporarily unavailable. Please try again."},503);

export async function POST(request:Request) {
  const admission=preflightRequest(request,"mastery-check");if(admission)return admission;
  try {
    if(!isAllowedRequestOrigin(request))return json({message:"Invalid request origin."},403);
    const body=await readJsonObject(request,8000,["action","sessionId"]);
    if(typeof body.action!=="string"||!["start","submit"].includes(body.action)||typeof body.sessionId!=="string"||!uuid.test(body.sessionId))return json({message:"Invalid checkpoint request."},400);
    const sessionId=body.sessionId.toLowerCase();
    if(!paidAiAllowed(process.env))return json({message:"Personalized tutoring is not enabled for this deployment."},503);
    const token=getBearerToken(request);const user=await getAuthenticatedUser(token);
    if(!token||!user||user.is_anonymous)return json({message:"Sign in with an approved account."},401);
    if(!await getTutorEligibility(token))return json({message:"Tutoring access is not currently approved."},403);
    const limited=admitVerifiedAccount("mastery-check",user.id);if(limited)return limited;
    // No anon-key fallback for privileged evidence writes.
    if(!process.env.SUPABASE_SERVICE_ROLE_KEY)return unavailable();
    const db=createSupabaseServerClient(token);
    const id=checkpointId(user.id,sessionId);
    const load=()=>db.from("learning_signals").select("id,signal_type,metadata,created_at").eq("id",id).eq("user_id",user.id).eq("session_id",sessionId).maybeSingle();
    const {data:session,error:sessionError}=await db.from("learning_sessions").select("pinned_problem,current_problem,tutor_thread,metadata").eq("id",sessionId).eq("user_id",user.id).maybeSingle();
    if(sessionError)return unavailable();
    if(!session)return json({message:"Tutoring session not found."},404);
    const present=(row: { signal_type:string;metadata:unknown;created_at:string })=>{
      const meta=row.metadata as {version?:string;questions?:string[];score?:number;family?:string;difficulty?:string};
      if((meta?.version!==CHECK_VERSION&&meta?.version!==EVIDENCE_VERSION)||!CHECK_TYPES.includes(row.signal_type as typeof CHECK_TYPES[number]))return unavailable();
      if(row.signal_type!==CHECK_PENDING){
        if(typeof meta.score!=="number"||![0,1,2].includes(meta.score)||(meta.score===2)!==(row.signal_type===CHECK_PASSED))return unavailable();
        return json({status:row.signal_type===CHECK_PASSED?"passed":"review",score:meta.score,total:2,...(meta.version===EVIDENCE_VERSION?{family:meta.family,difficulty:meta.difficulty}:{})});
      }
      if(Date.now()-Date.parse(row.created_at)>CHECK_TTL_MS)return json({status:"expired",message:"This check expired. Continue practicing in a new tutoring session."});
      if(!Array.isArray(meta.questions)||meta.questions.length!==2)return unavailable();
      return json({status:"pending",questions:meta.questions,...(meta.version===EVIDENCE_VERSION?{family:meta.family,difficulty:meta.difficulty}:{})});
    };
    const {data:existing,error:readError}=await load();
    if(readError)return unavailable();
    if(existing&&existing.signal_type!==CHECK_PENDING)return present(existing);
    const source=session.pinned_problem??session.current_problem;
    const {data:last,error:turnError}=await db.from("conversation_messages").select("id,content,metadata").eq("session_id",sessionId).eq("user_id",user.id).eq("role","user").order("created_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
    if(turnError)return unavailable();
    const worksheet= session.tutor_thread?.worksheetContext || session.metadata?.worksheetContext;
    if(typeof source!=="string"||worksheet||!last||!eligibleSource(source,last.content)||last.metadata?.answerEvaluation?.completedProblem!==true||last.metadata?.answerEvaluation?.verdict!=="correct")return json({message:"Complete a supported equation before starting an independent check."},409);
    const pinHash=sourceFingerprint(source);
    if(body.action==="start"){
      if(existing){
        if(existing.metadata?.sourceTurn!==last.id||existing.metadata?.pinHash!==pinHash)return json({message:"The tutoring context changed. Start a new chat for another check."},409);
        return present(existing);
      }
      const family=equationFamily(source);if(!family)return unavailable();
      // Fail to standard on unavailable history; never advance on incomplete evidence.
      const progress=await readMasteryProgress(db,user.id).catch(()=>null);
      const difficulty=progress?.families.find(p=>p.family===family)?.nextDifficulty??"standard";
      const questions=generateIndependentQuestions(source,last.content,undefined,difficulty);if(!questions)return unavailable();
      const {data:created,error:insertError}=await db.from("learning_signals").insert({
        id,user_id:user.id,session_id:sessionId,signal_type:CHECK_PENDING,topic:"Algebra",skill:"Linear equations",
        metadata:{version:EVIDENCE_VERSION,questions,sourceTurn:last.id,pinHash,family,difficulty}
      }).select("id,signal_type,metadata,created_at").single();
      if(!insertError&&created)return present(created);
      // Concurrent starts share the same primary key; do not create a second row.
      if(insertError?.code==="23505"){
        const again=await load();
        if(!again.error&&again.data&&again.data.metadata?.sourceTurn===last.id&&again.data.metadata?.pinHash===pinHash)return present(again.data);
      }
      return unavailable();
    }
    if(!existing||existing.metadata?.sourceTurn!==last.id||existing.metadata?.pinHash!==pinHash)return json({message:"Start a fresh independent check before submitting."},409);
    if(Date.now()-Date.parse(existing.created_at)>CHECK_TTL_MS)return present(existing);
    const answers=body.answers;
    if(!Array.isArray(answers)||answers.length!==2||answers.some(a=>typeof a!=="string"||a.length>200||!a.trim()))return json({message:"Enter two equation answers."},400);
    if(answers.some(hasExplicitDistress))return json({message:DISTRESS_NOTICE,safetyNotice:true});
    if(containsDirectIdentifier(answers))return json({message:PRIVACY_NOTICE},400);
    const notice=tutorRequestNotice(...answers);if(notice)return json({message:notice,safetyNotice:true});
    const questions=existing.metadata?.questions;
    const version=existing.metadata?.version;
    if((version!==CHECK_VERSION&&version!==EVIDENCE_VERSION)||!Array.isArray(questions)||questions.some((q:unknown)=>typeof q!=="string"))return unavailable();
    const family=equationFamily(source), difficulty=existing.metadata?.difficulty;
    if(version===EVIDENCE_VERSION&&(!family||existing.metadata?.family!==family||!["standard","challenge"].includes(difficulty)||questions.some((q:string)=>equationFamily(q)!==family)))return unavailable();
    const score=scoreIndependentQuestions(questions,answers);
    if(score===null)return json({message:"Enter each answer as an equation, such as x = 2."},400);
    // Atomic compare-and-set: one scored submission, even under concurrent POSTs.
    // Capture the operation family, tier and settlement time, never answers or question text.
    const settledAt=new Date().toISOString();
    if(Date.parse(settledAt)-Date.parse(existing.created_at)>CHECK_TTL_MS)return present(existing);
    const observedError=score===2?undefined:observedReviewError(questions,answers);
    const metadata=version===EVIDENCE_VERSION?{version,score,family,difficulty,settledAt,...(observedError?{observedError}:{})}:{version,score};
    const {data:saved,error:saveError}=await db.from("learning_signals").update({
      signal_type:score===2?CHECK_PASSED:CHECK_REVIEW,metadata
    }).eq("id",id).eq("user_id",user.id).eq("session_id",sessionId).eq("signal_type",CHECK_PENDING).select("id,signal_type,metadata,created_at").maybeSingle();
    if(saveError)return unavailable();
    if(saved)return present(saved);
    const again=await load();return !again.error&&again.data?present(again.data):unavailable();
  }catch(error){if(error instanceof ApiInputError)return json({message:error.message},error.status);return unavailable();}
}

export async function GET(request:Request) {
  const admission=preflightRequest(request,"mastery-progress");if(admission)return admission;
  try {
    if(!isAllowedRequestOrigin(request))return json({message:"Invalid request origin."},403);
    if(!paidAiAllowed(process.env))return unavailable();
    const token=getBearerToken(request);const user=await getAuthenticatedUser(token);
    if(!token||!user||user.is_anonymous)return json({message:"Sign in with an approved account."},401);
    if(!await getTutorEligibility(token))return json({message:"Tutoring access is not currently approved."},403);
    const limited=admitVerifiedAccount("mastery-progress",user.id);if(limited)return limited;
    if(!process.env.SUPABASE_SERVICE_ROLE_KEY)return unavailable();
    const db=createSupabaseServerClient(token),state=await readMasteryState(db,user.id);
    if(!state)return unavailable();
    const transfer=await readTransferSummary(db,user.id,eligibleTransferAnchor(state.anchors));
    return json({...state.progress,transfer});
  }catch{return unavailable();}
}

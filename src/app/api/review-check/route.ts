import { randomUUID } from "node:crypto";
import { ApiInputError, isAllowedRequestOrigin, readJsonObject } from "@/lib/apiSecurity";
import { paidAiAllowed } from "@/lib/deploymentIsolation";
import { preflightRequest, admitVerifiedAccount } from "@/lib/requestAdmission";
import { createSupabaseServerClient,getAuthenticatedUser,getBearerToken,getTutorEligibility } from "@/lib/usageLimits";
import { containsDirectIdentifier,hasExplicitDistress,tutorRequestNotice,PRIVACY_NOTICE,DISTRESS_NOTICE } from "@/lib/studentSafety";
import { CHECK_TTL_MS,equationFamily,scoreIndependentQuestions,type EquationFamily } from "@/lib/independentCheck";
import { FAMILIES,readMasteryState } from "@/lib/masteryEvidence";
import { REVIEW_VERSION,REVIEW_PENDING,REVIEW_PASSED,REVIEW_RETRY,reviewId,generateReviewQuestions,canonicalReviewQuestion,observedReviewError,isErrorPattern } from "@/lib/reviewCheck";

export const dynamic="force-dynamic";
const json=(body:object,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const unavailable=()=>json({message:"Review is temporarily unavailable. Please try again."},503);
const conflict=()=>json({message:"This review is not due or the learning context changed. Refresh your progress."},409);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields="id,user_id,session_id,signal_type,metadata,created_at";
type Row={id:string;user_id:string;session_id:string|null;signal_type:string;metadata:Record<string,unknown>;created_at:string};

export async function POST(request:Request){
  const admission=preflightRequest(request,"review-check");if(admission)return admission;
  try{
    if(!isAllowedRequestOrigin(request))return json({message:"Invalid request origin."},403);
    const body=await readJsonObject(request,8000,["action"]);
    if(body.action!=="start"&&body.action!=="submit")return json({message:"Invalid review request."},400);
    if(!paidAiAllowed(process.env))return unavailable();
    const token=getBearerToken(request),user=await getAuthenticatedUser(token);
    if(!token||!user||user.is_anonymous)return json({message:"Sign in with an approved account."},401);
    if(!await getTutorEligibility(token))return json({message:"Tutoring access is not currently approved."},403);
    const limited=admitVerifiedAccount("review-check",user.id);if(limited)return limited;
    if(!process.env.SUPABASE_SERVICE_ROLE_KEY)return unavailable();
    const db=createSupabaseServerClient(token);
    const load=(id:string)=>db.from("learning_signals").select(fields).eq("id",id).eq("user_id",user.id).maybeSingle();
    const valid=(row:Row)=>row.user_id===user.id&&row.session_id&&row.metadata?.version===REVIEW_VERSION&&
      FAMILIES.includes(row.metadata.family as EquationFamily)&&typeof row.metadata.anchorId==="string"&&uuid.test(row.metadata.anchorId)&&
      row.id===reviewId(user.id,row.metadata.family as EquationFamily,row.metadata.anchorId)&&
      (row.metadata.kind==="retention"||row.metadata.kind==="recovery");
    const present=(row:Row)=>{
      if(!valid(row))return unavailable();
      const m=row.metadata;
      if(row.signal_type===REVIEW_PASSED||row.signal_type===REVIEW_RETRY){
        if(typeof m.score!=="number"||![0,1,2].includes(m.score)||(m.score===2)!==(row.signal_type===REVIEW_PASSED))return unavailable();
        return json({status:row.signal_type===REVIEW_PASSED?"passed":"practice_needed",score:m.score,total:2,kind:m.kind});
      }
      if(row.signal_type!==REVIEW_PENDING||typeof m.attempt!=="string"||!uuid.test(m.attempt)||!Array.isArray(m.questions)||m.questions.length!==2)return unavailable();
      const age=Date.now()-Date.parse(row.created_at);
      if(!Number.isFinite(age)||age<0)return unavailable();
      if(age>=CHECK_TTL_MS)return json({status:"expired"},409);
      return json({status:"pending",reviewId:row.id,attempt:m.attempt,questions:m.questions,kind:m.kind});
    };
    const state=()=>readMasteryState(db,user.id);
    if(body.action==="start"){
      if(!FAMILIES.includes(body.family as EquationFamily))return json({message:"Invalid skill."},400);
      const s=await state();if(!s)return unavailable();
      const anchor=s.anchors.find(a=>a.family===body.family);
      // The browser chooses only a family, never dates, difficulty, or source evidence.
      if(!anchor||Date.now()<anchor.dueAt)return conflict();
      const id=reviewId(user.id,anchor.family,anchor.id);
      const current=await load(id);if(current.error)return unavailable();
      if(current.data){
        if(!valid(current.data)||current.data.session_id!==anchor.sessionId||current.data.metadata.kind!==anchor.kind)return unavailable();
        if(current.data.signal_type!==REVIEW_PENDING||Date.now()-Date.parse(current.data.created_at)<CHECK_TTL_MS)return present(current.data);
      }
      const questions=generateReviewQuestions(anchor.family);if(!questions)return unavailable();
      const metadata={version:REVIEW_VERSION,family:anchor.family,anchorId:anchor.id,kind:anchor.kind,...(anchor.focus?{focus:anchor.focus}:{}),attempt:randomUUID(),questions};
      if(current.data){
        // Renew expired pending rows in place; stale answer tokens cannot score the new attempt.
        const {data,error}=await db.from("learning_signals").update({metadata,created_at:new Date().toISOString()})
          .eq("id",id).eq("user_id",user.id).eq("session_id",anchor.sessionId).eq("signal_type",REVIEW_PENDING)
          .eq("metadata->>attempt",current.data.metadata.attempt).eq("created_at",current.data.created_at).select(fields).maybeSingle();
        if(error)return unavailable();if(data)return present(data);
      }else{
        const {data,error}=await db.from("learning_signals").insert({id,user_id:user.id,session_id:anchor.sessionId,signal_type:REVIEW_PENDING,topic:"Algebra",skill:"Linear equations",metadata}).select(fields).single();
        if(!error&&data)return present(data);
        if(error?.code!=="23505")return unavailable();
      }
      const retry=await load(id);return !retry.error&&retry.data?present(retry.data):unavailable();
    }
    if(typeof body.reviewId!=="string"||!uuid.test(body.reviewId)||typeof body.attempt!=="string"||!uuid.test(body.attempt))return json({message:"Invalid review submission."},400);
    const result=await load(body.reviewId.toLowerCase());
    if(result.error)return unavailable();if(!result.data)return json({message:"Review not found."},404);
    const row:Row=result.data;if(!valid(row))return unavailable();
    if(row.signal_type!==REVIEW_PENDING)return present(row);
    const m=row.metadata;
    if(body.attempt!==m.attempt)return conflict();
    const age=Date.now()-Date.parse(row.created_at);if(!Number.isFinite(age)||age<0)return unavailable();
    if(age>=CHECK_TTL_MS)return present(row);
    const s=await state();if(!s)return unavailable();
    const anchor=s.anchors.find(a=>a.family===m.family);
    if(!anchor||anchor.id!==m.anchorId||anchor.sessionId!==row.session_id||anchor.kind!==m.kind||Date.now()<anchor.dueAt)return conflict();
    const answers=body.answers;
    if(!Array.isArray(answers)||answers.length!==2||answers.some(a=>typeof a!=="string"||!a.trim()||a.length>200))return json({message:"Enter two equation answers."},400);
    if(answers.some(hasExplicitDistress))return json({message:DISTRESS_NOTICE,safetyNotice:true});
    if(containsDirectIdentifier(answers))return json({message:PRIVACY_NOTICE},400);
    const notice=tutorRequestNotice(...answers);if(notice)return json({message:notice,safetyNotice:true},400);
    const qs=m.questions;
    if(!Array.isArray(qs)||qs.length!==2||qs.some(q=>typeof q!=="string"||equationFamily(canonicalReviewQuestion(q)??"")!==m.family))return unavailable();
    const score=scoreIndependentQuestions(qs,answers);if(score===null)return json({message:"Enter each answer as an equation, such as x = 2."},400);
    const settledAt=new Date().toISOString();
    if(Date.parse(settledAt)-Date.parse(row.created_at)>=CHECK_TTL_MS)return present(row);
    const observedError=score===2?undefined:observedReviewError(qs,answers);
    const metadata={version:REVIEW_VERSION,family:m.family,anchorId:m.anchorId,kind:m.kind,score,settledAt,
      ...(isErrorPattern(m.focus)?{focus:m.focus}:{}),...(observedError?{observedError}:{})};
    const saved=await db.from("learning_signals").update({metadata,signal_type:score===2?REVIEW_PASSED:REVIEW_RETRY})
      .eq("id",row.id).eq("user_id",user.id).eq("session_id",row.session_id).eq("signal_type",REVIEW_PENDING)
      .eq("metadata->>attempt",body.attempt).eq("created_at",row.created_at).select(fields).maybeSingle();
    if(saved.error)return unavailable();if(saved.data)return present(saved.data);
    const again=await load(row.id);return !again.error&&again.data&&again.data.signal_type!==REVIEW_PENDING?present(again.data):conflict();
  }catch(error){return error instanceof ApiInputError?json({message:error.message},error.status):unavailable();}
}

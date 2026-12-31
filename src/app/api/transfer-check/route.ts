import {randomUUID} from "node:crypto";
import {ApiInputError,isAllowedRequestOrigin,readJsonObject} from "@/lib/apiSecurity";
import {paidAiAllowed} from "@/lib/deploymentIsolation";
import {preflightRequest,admitVerifiedAccount} from "@/lib/requestAdmission";
import {createSupabaseServerClient,getAuthenticatedUser,getBearerToken,getTutorEligibility} from "@/lib/usageLimits";
import {containsDirectIdentifier,hasExplicitDistress,tutorRequestNotice,PRIVACY_NOTICE,DISTRESS_NOTICE} from "@/lib/studentSafety";
import {CHECK_TTL_MS} from "@/lib/independentCheck";
import {readMasteryState} from "@/lib/masteryEvidence";
import {TRANSFER_VERSION,TRANSFER_PENDING,TRANSFER_SETTLED,transferId,transferItems,newTransferVariant,scoreTransfer,validTransferResults,transferScores,eligibleTransferAnchor} from "@/lib/transferCheck";
import {TRANSFER_FIELDS,UUID,validTransferRow,type TransferRow} from "@/lib/transferState";

export const dynamic="force-dynamic";
const json=(body:object,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const unavailable=()=>json({message:"Applied practice is temporarily unavailable. Please try again."},503);
const conflict=()=>json({message:"This check is not available or your learning context changed. Refresh your progress."},409);
export async function POST(request:Request){
 const admission=preflightRequest(request,"transfer-check");if(admission)return admission;
 try{
  if(!isAllowedRequestOrigin(request))return json({message:"Invalid request origin."},403);
  const body=await readJsonObject(request,8000,["action"]);
  if(body.action!=="start"&&body.action!=="submit")return json({message:"Invalid applied check request."},400);
  if(!paidAiAllowed(process.env))return unavailable();
  const token=getBearerToken(request),user=await getAuthenticatedUser(token);
  if(!token||!user||user.is_anonymous)return json({message:"Sign in with an approved account."},401);
  if(!await getTutorEligibility(token))return json({message:"Tutoring access is not currently approved."},403);
  const limit=admitVerifiedAccount("transfer-check",user.id);if(limit)return limit;
  if(!process.env.SUPABASE_SERVICE_ROLE_KEY)return unavailable();
  const db=createSupabaseServerClient(token);
  const load=(id:string)=>db.from("learning_signals").select(TRANSFER_FIELDS).eq("id",id).eq("user_id",user.id).abortSignal(AbortSignal.timeout(4000)).maybeSingle();
  const present=(row:TransferRow)=>{
    if(!validTransferRow(row,user.id))return unavailable();
    const m=row.metadata,items=transferItems(m.variant as number);if(!items)return unavailable();
    if(row.signal_type===TRANSFER_SETTLED){
      const results=m.results;if(!validTransferResults(results))return unavailable();
      return json({status:"completed",...transferScores(results),items:items.map((q,i)=>({prompt:q.prompt,unit:q.unit,model:q.model,answer:q.answer,modelCorrect:results[i].modelCorrect,answerCorrect:results[i].answerCorrect}))});
    }
    if(Date.now()-Date.parse(row.created_at)>=CHECK_TTL_MS)return json({status:"expired"},409);
    return json({status:"pending",checkId:row.id,attempt:m.attempt,items:items.map(q=>({prompt:q.prompt,unit:q.unit}))});
  };
  const state=()=>readMasteryState(db,user.id);
  if(body.action==="start"){
    const s=await state();if(!s)return unavailable();
    const anchor=eligibleTransferAnchor(s.anchors);if(!anchor)return conflict();
    const id=transferId(user.id,anchor.id),current=await load(id);
    if(current.error)return unavailable();
    if(current.data){
      if(!validTransferRow(current.data,user.id)||current.data.session_id!==anchor.sessionId||current.data.metadata.anchorId!==anchor.id)return unavailable();
      if(current.data.signal_type===TRANSFER_SETTLED||Date.now()-Date.parse(current.data.created_at)<CHECK_TTL_MS)return present(current.data);
    }
    // Only the server chooses the anchor, variant and attempt. A new token
    // invalidates an expired attempt; never create a second row for this anchor.
    const variant=newTransferVariant(current.data?.metadata.variant);if(variant===null)return unavailable();
    const metadata={version:TRANSFER_VERSION,anchorId:anchor.id,attempt:randomUUID(),variant};
    if(current.data){
      const {data,error}=await db.from("learning_signals").update({metadata,created_at:new Date().toISOString()})
        .eq("id",id).eq("user_id",user.id).eq("session_id",anchor.sessionId).eq("signal_type",TRANSFER_PENDING)
        .eq("metadata->>attempt",current.data.metadata.attempt).eq("created_at",current.data.created_at).select(TRANSFER_FIELDS).maybeSingle();
      if(error)return unavailable();if(data)return present(data);
    }else{
      const {data,error}=await db.from("learning_signals").insert({id,user_id:user.id,session_id:anchor.sessionId,signal_type:TRANSFER_PENDING,topic:"Algebra",skill:"Applied linear equations",metadata}).select(TRANSFER_FIELDS).single();
      if(!error&&data)return present(data);if(error?.code!=="23505")return unavailable();
    }
    const retry=await load(id);return !retry.error&&retry.data?present(retry.data):unavailable();
  }
  if(typeof body.checkId!=="string"||!UUID.test(body.checkId)||typeof body.attempt!=="string"||!UUID.test(body.attempt))return json({message:"Invalid applied submission."},400);
  const found=await load(body.checkId.toLowerCase());if(found.error)return unavailable();if(!found.data)return json({message:"Check not found."},404);
  const row:TransferRow=found.data,m=row.metadata;if(!validTransferRow(row,user.id))return unavailable();
  if(row.signal_type===TRANSFER_SETTLED)return present(row);
  if(m.attempt!==body.attempt)return conflict();
  if(Date.now()-Date.parse(row.created_at)>=CHECK_TTL_MS)return present(row);
  const s=await state();if(!s)return unavailable();
  const anchor=eligibleTransferAnchor(s.anchors);
  if(!anchor||anchor.id!==m.anchorId||anchor.sessionId!==row.session_id)return conflict();
  const responses=body.responses;
  if(!Array.isArray(responses)||responses.length!==2||responses.some(r=>!r||typeof r.model!=="string"||typeof r.answer!=="string"||r.model.length>160||r.answer.length>32))return json({message:"Enter an equation and number for each problem."},400);
  const text=responses.flatMap(r=>[r.model,r.answer]);
  if(text.some(hasExplicitDistress))return json({message:DISTRESS_NOTICE,safetyNotice:true});
  if(containsDirectIdentifier(...text))return json({message:PRIVACY_NOTICE},400);
  const notice=tutorRequestNotice(...text);if(notice)return json({message:notice,safetyNotice:true},400);
  const items=transferItems(m.variant as number);if(!items)return unavailable();
  const results=scoreTransfer(items,responses);if(!results)return json({message:"Use a mathematical equation with x and a whole-number answer for each problem. Rewrite the equation using the original quantities."},400);
  const settledAt=new Date().toISOString();
  if(Date.parse(settledAt)-Date.parse(row.created_at)>=CHECK_TTL_MS)return present(row);
  // Preserve only generator version, public variant, aggregateable booleans
  // and timestamps; never persist submitted equations or numbers.
  const metadata={version:TRANSFER_VERSION,anchorId:m.anchorId,variant:m.variant,results,settledAt};
  const saved=await db.from("learning_signals").update({metadata,signal_type:TRANSFER_SETTLED})
    .eq("id",row.id).eq("user_id",user.id).eq("session_id",row.session_id).eq("signal_type",TRANSFER_PENDING)
    .eq("metadata->>attempt",body.attempt).eq("created_at",row.created_at).select(TRANSFER_FIELDS).maybeSingle();
  if(saved.error)return unavailable();if(saved.data)return present(saved.data);
  const again=await load(row.id);return !again.error&&again.data&&again.data.signal_type===TRANSFER_SETTLED?present(again.data):conflict();
 }catch(error){return error instanceof ApiInputError?json({message:error.message},error.status):unavailable();}
}

import type {SupabaseClient} from "@supabase/supabase-js";
import type {ReviewAnchor} from "./masteryEvidence";
import {CHECK_TTL_MS} from "./independentCheck";
import {TRANSFER_VERSION,TRANSFER_PENDING,TRANSFER_SETTLED,transferId,transferItems,validTransferResults,transferScores,type TransferSummary} from "./transferCheck";
export const TRANSFER_FIELDS="id,user_id,session_id,signal_type,metadata,created_at";
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type TransferRow={id:string;user_id:string;session_id:string|null;signal_type:string;metadata:Record<string,unknown>;created_at:string};
export function validTransferRow(row:TransferRow,owner:string,now=Date.now()):boolean {
 const m=row.metadata,start=Date.parse(row.created_at);
 if(row.user_id!==owner||!row.session_id||!m||m.version!==TRANSFER_VERSION||
    typeof m.anchorId!=="string"||!UUID.test(m.anchorId)||row.id!==transferId(owner,m.anchorId)||
    typeof m.variant!=="number"||!transferItems(m.variant)||!Number.isFinite(start)||start>now)return false;
 if(row.signal_type===TRANSFER_PENDING)return typeof m.attempt==="string"&&UUID.test(m.attempt);
 if(row.signal_type!==TRANSFER_SETTLED||!validTransferResults(m.results)||typeof m.settledAt!=="string")return false;
 const settled=Date.parse(m.settledAt);
 return Number.isFinite(settled)&&settled>=start&&settled-start<CHECK_TTL_MS&&settled<=now;
}
export async function readTransferSummary(db:SupabaseClient,owner:string,anchor:ReviewAnchor|undefined):Promise<TransferSummary>{
 if(!anchor)return {status:"not_ready"};
 try{
  const {data,error}=await db.from("learning_signals").select(TRANSFER_FIELDS).eq("id",transferId(owner,anchor.id)).eq("user_id",owner).eq("session_id",anchor.sessionId).abortSignal(AbortSignal.timeout(2000)).maybeSingle();
  if(error)return {status:"unavailable"};
  if(!data)return {status:"available"};
  const row=data as TransferRow;
  if(!validTransferRow(row,owner)||row.metadata.anchorId!==anchor.id)return {status:"unavailable"};
  if(row.signal_type===TRANSFER_PENDING)return {status:Date.now()-Date.parse(row.created_at)>=CHECK_TTL_MS?"available":"pending"};
  const results=row.metadata.results;
  return validTransferResults(results)?{status:"completed",...transferScores(results)}:{status:"unavailable"};
 }catch{return {status:"unavailable"};}
}

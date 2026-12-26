import "server-only";
import {createHmac,randomUUID,timingSafeEqual} from "node:crypto";
import {isIP} from "node:net";
import {NextResponse} from "next/server";
import {AtomicUsageError,beginUsageScope,readPricingPolicy} from "./atomicUsage";
import {createSupabaseServerClient,type UsageEventType} from "./usageLimits";

const cookieName="__Host-stepwise_trial";
const ttl=30*24*60*60;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unavailable=()=>new AtomicUsageError("The guest AI demo is temporarily unavailable. Please sign in or try later.");
function key(){
  const k=process.env.STEPWISE_USAGE_HMAC_KEY;
  if(!k || !/^[A-Za-z0-9_-]{43}$/.test(k) || Buffer.from(k,"base64url").length!==32) throw unavailable();
  return Buffer.from(k,"base64url");
}
function digest(k:Buffer,domain:string,value:string){
  return createHmac("sha256",k).update(domain+"\0"+value).digest();
}
export function networkPrefix(ip:string):string {
  if(isIP(ip)===4) return "v4:"+ip;
  if(isIP(ip)!==6 || ip.includes("%")) throw unavailable();
  const canonical=new URL("http://["+ip+"]/").hostname.slice(1,-1);
  const halves=canonical.split("::");
  const left=halves[0]?halves[0].split(":"):[];
  const right=halves.length===2 && halves[1]?halves[1].split(":"):[];
  const parts=halves.length===2?[...left,...Array(8-left.length-right.length).fill("0"),...right]:left;
  const nums=parts.map(x=>parseInt(x,16));
  if(nums.length!==8 || nums.some(x=>!Number.isInteger(x))) throw unavailable();
  if(nums.slice(0,5).every(x=>x===0) && nums[5]===65535) return "v4:"+[nums[6]>>8,nums[6]&255,nums[7]>>8,nums[7]&255].join(".");
  return "v6:"+nums.slice(0,4).map(x=>x.toString(16)).join(":");
}
export function trialIdentity(request:Request){
  // No trusted client IP outside the production Vercel edge. Never trust a
  // client-supplied fallback header, and never enable guest paid AI in Preview.
  if(process.env.VERCEL!=="1" || process.env.VERCEL_ENV!=="production" || process.env.STEPWISE_ANON_AI_ENABLED!=="true") throw unavailable();
  const k=key();
  const ip=request.headers.get("x-vercel-forwarded-for");
  if(!ip) throw unavailable();
  const prefix=networkPrefix(ip);
  const now=Math.floor(Date.now()/1000);
  const raw=request.headers.get("cookie")?.split(";").map(c=>c.trim()).find(c=>c.startsWith(cookieName+"="))?.slice(cookieName.length+1);
  let sessionId=randomUUID() as string,issued=now;
  if(raw){
    const [id,stamp,sig,...extra]=raw.split(".");
    const t=Number(stamp);
    if(!extra.length && uuid.test(id) && /^\d{10}$/.test(stamp) && t<=now && t>now-ttl && /^[A-Za-z0-9_-]{43}$/.test(sig??"")){
      const expected=digest(k,"anon-session",id+"."+stamp);
      const actual=Buffer.from(sig,"base64url");
      if(actual.length===expected.length && timingSafeEqual(actual,expected)){sessionId=id;issued=t;}
    }
  }
  const payload=sessionId+"."+issued;
  const signed=payload+"."+digest(k,"anon-session",payload).toString("base64url");
  const day=new Date(now*1000).toISOString().slice(0,10);
  return {sessionId,day,networkDigest:"\\x"+digest(k,"anon-network",day+"|"+prefix).toString("hex"),
    attach<T extends NextResponse>(response:T,used?:number){
      response.cookies.set({name:cookieName,value:signed,httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:Math.max(0,issued+ttl-Math.floor(Date.now()/1000))});
      if(used!==undefined) response.cookies.set({name:"stepwise_trial_usage",value:JSON.stringify({used}),secure:true,sameSite:"lax",path:"/",maxAge:Math.max(0,issued+ttl-Math.floor(Date.now()/1000))});
      return response;
    }};
}
export type TrialIdentity=ReturnType<typeof trialIdentity>;
export async function prepareAnonymousUsage(input:{identity:TrialIdentity;request:Request;eventType:UsageEventType;payload:unknown;maxCalls:number;maxOutputTokens:number}){
  const requestId=input.request.headers.get("idempotency-key");
  if(!requestId || !uuid.test(requestId)) throw new AtomicUsageError("Missing or invalid request identifier.",400);
  const model=process.env.STEPWISE_ANON_MODEL;
  if(!model || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw unavailable();
  const policy=readPricingPolicy(process.env.STEPWISE_AI_COST_POLICY_JSON,[model]);
  const fingerprint="\\x"+digest(key(),"anon-request",JSON.stringify([input.identity.sessionId,requestId.toLowerCase(),input.eventType,policy.version,policy.approvalHash,model,input.payload])).toString("hex");
  const client=createSupabaseServerClient(null);
  return beginUsageScope({policy,maxCalls:input.maxCalls,maxOutputTokens:input.maxOutputTokens,forcedModel:model,rpc:async args=>{
    const shared={p_request_id:requestId,p_event_type:input.eventType,p_fingerprint:fingerprint};
    const {data,error}=args.p_action==="dispatch"
      ? await client.rpc("stepwise_authorize_ai_dispatch_v2",{...shared,p_actor_id:input.identity.sessionId,p_guest:true,...args})
      : args.p_action==="record" ? await client.rpc("stepwise_record_ai_call_v2",{...shared,p_actor_id:input.identity.sessionId,p_guest:true,...args})
      : await client.rpc("stepwise_transition_anonymous_usage",{...shared,p_session_id:input.identity.sessionId,p_network_digest:input.identity.networkDigest,p_network_day:input.identity.day,...args});
    if(error || !data || typeof data.decision!=="string") throw unavailable();
    if(data.decision==="reserved" && (!Number.isInteger(data.used)||data.used<1||data.used>5)) throw unavailable();
    return data;
  }});
}

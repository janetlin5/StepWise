// Server-only request admission: no database, raw IP retention, or additional service.
// This is an opportunistic per-warm-process guard, NOT a distributed rate limit.
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";

export const REQUEST_LIMITS = {
  "transfer-check": { network: 60, account: 6, bytes: 8000 },
  "review-check": { network: 60, account: 6, bytes: 8000 },
  "mastery-progress": { network: 60, account: 12, bytes: 0 },
  "mastery-check": { network: 60, account: 6, bytes: 8000 },
  "demo-help": { network: 120, account: 15, bytes: 256000 },
  "analyze-homework": { network: 60, account: 5, bytes: 4400000 },
  "assignments": { network: 180, account: 20, bytes: 48000 },
  "feedback": { network: 60, account: 5, bytes: 32000 },
  "conversation-read": { network: 240, account: 60, bytes: 0 },
  "conversation-write": { network: 120, account: 30, bytes: 8000 },
  "preview-health": { network: 60, account: 0, bytes: 0 },
} as const;
type Route = keyof typeof REQUEST_LIMITS;

export function canonicalNetwork(ip: string | null): string | null {
  if (!ip || ip.length > 64 || ip.includes("%")) return null;
  if (isIP(ip) === 4) return "v4:" + ip;
  if (isIP(ip) !== 6) return null;
  const host = new URL("http://[" + ip + "]/").hostname.slice(1,-1);
  const [left,right] = host.split("::");
  const a = left ? left.split(":") : [], b = right ? right.split(":") : [];
  const words = right !== undefined ? [...a,...Array(8-a.length-b.length).fill("0"),...b] : a;
  if (words.length !== 8) return null;
  const n = words.map(x=>parseInt(x,16));
  if (n.slice(0,5).every(x=>x===0) && n[5]===65535) return "v4:" + [n[6]>>8,n[6]&255,n[7]>>8,n[7]&255].join(".");
  return "v6:" + n.slice(0,4).map(x=>x.toString(16)).join(":");
}

export function createRequestLimiter(now:()=>number=()=>performance.now(), capacity=4096, windowMs=60000) {
  // Separate budget/maps per route AND type; no unbounded map or per-IP timer.
  // Reset as a unit on the monotonic window; no wall-clock rollback issue.
  const secret = randomBytes(32);
  let epoch = Math.floor(now()/windowMs);
  const groups = new Map<string,Map<string,number>>();
  function take(route:Route, kind:"network"|"account", identity:string): number {
    const limit=REQUEST_LIMITS[route][kind];
    if (!limit) return 0;
    const time=now(), current=Math.floor(time/windowMs);
    if(current!==epoch){groups.clear();epoch=current;}
    const retry=Math.max(1,Math.ceil(((epoch+1)*windowMs-time)/1000));
    const group=route+":"+kind;
    let counts=groups.get(group);
    if(!counts){ counts=new Map();groups.set(group,counts); }
    const key=createHmac("sha256",secret).update(group+"\0"+identity).digest("hex");
    const used=counts.get(key)??0;
    // If saturated, bound memory without evicting active identities (which
    // would otherwise allow a client to reset its limit with key churn).
    if(used>=limit || (!counts.has(key) && counts.size>=capacity)) return retry;
    counts.set(key,used+1);
    return 0;
  }
  return {take};
}
const limiter=createRequestLimiter();
type AdmissionReason = "network_limit" | "account_limit" | "invalid_authorization" | "invalid_length" | "oversized_body" | "unsupported_encoding";
type AdmissionSignal = {event:"stepwise.request_admission";route:Route;reason:AdmissionReason;count_at_least:number;window_seconds:60};
// Bounded, coarse signals only: no identity, headers, body, URL, query or exact per-user activity.
// At most four entries per route/reason per minute per instance; no timer, storage or external call.
export function createAdmissionTelemetry(now:()=>number=()=>performance.now(),emit:(signal:AdmissionSignal)=>void=signal=>console.warn(JSON.stringify(signal))) {
  let epoch=Math.floor(now()/60000);
  const counts=new Map<string,number>();
  function record(route:Route,reason:AdmissionReason) {
    const current=Math.floor(now()/60000);
    if(current!==epoch){counts.clear();epoch=current;}
    const group=route+":"+reason;
    const count=Math.min(1000,(counts.get(group)??0)+1);
    if(counts.get(group)===1000) return;
    counts.set(group,count);
    if(count===1 || count===10 || count===100 || count===1000){
      try { emit({event:"stepwise.request_admission",route,reason,count_at_least:count,window_seconds:60}); }
      catch { /* Telemetry must never alter a security decision. */ }
    }
  }
  return {record};
}
const telemetry=createAdmissionTelemetry();
function limited(retry:number):Response {
  return Response.json({message:"Too many requests. Please try again shortly."},{
    status:429,headers:{"Retry-After":String(retry),"Cache-Control":"private, no-store"}
  });
}
function error(status:number,message:string) {
  return Response.json({message},{status,headers:{"Cache-Control":"private, no-store"}});
}
function hosted(env:NodeJS.ProcessEnv) {
  return env.VERCEL==="1" && (env.VERCEL_ENV==="preview" || env.VERCEL_ENV==="production");
}
export function preflightRequest(request:Request,route:Route,env=process.env,guard=limiter,signals=telemetry):Response|null {
  const deployed=hosted(env);
  const note=(reason:AdmissionReason)=>{if(deployed)signals.record(route,reason);};
  // Only Vercel's own forwarded header in the hosted deployment, never
  // X-Forwarded-For or a caller-provided alternate identity. Missing/invalid
  // edge metadata skips this optional limiter, not auth/paid usage controls.
  if(deployed) {
    const network=canonicalNetwork(request.headers.get("x-vercel-forwarded-for"));
    if(network){const retry=guard.take(route,"network",network);if(retry){note("network_limit");return limited(retry);}}
  }
  const authorization=request.headers.get("authorization");
  if(authorization!==null && (authorization.length>8192 || !/^Bearer [^\s,]+$/i.test(authorization)))
    {note("invalid_authorization");return error(401,"Please sign in with a valid account.");}
  const max=REQUEST_LIMITS[route].bytes;
  if(max) {
    const length=request.headers.get("content-length");
    if(length!==null && !/^\d+$/.test(length)){note("invalid_length");return error(400,"Invalid request length.");}
    if(length!==null && Number(length)>max){note("oversized_body");return error(413,"This upload or message is too large.");}
    const encoding=request.headers.get("content-encoding");
    if(encoding!==null && encoding.toLowerCase()!=="identity"){note("unsupported_encoding");return error(415,"Compressed request bodies are not supported.");}
  }
  return null;
}
// Call only with an identity verified by getAuthenticatedUser (live session).
export function admitVerifiedAccount(route:Route,accountId:string,env=process.env,guard=limiter,signals=telemetry):Response|null {
  if(!hosted(env)) return null;
  const retry=guard.take(route,"account",accountId);
  if(retry){signals.record(route,"account_limit");return limited(retry);}
  return null;
}

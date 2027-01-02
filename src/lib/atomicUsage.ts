import "server-only";
import { createHash, createHmac, randomUUID } from "node:crypto";
import type OpenAI from "openai";
import { governTutorParams, safetyCheckedCompletion } from "./studentModeration";
import { createSupabaseServerClient, getTutorEligibility, type UsageEventType } from "./usageLimits";

export class AtomicUsageError extends Error {
  constructor(message: string, readonly status = 503) { super(message); }
}
type Rate = {
  maxInputTokens: number;
  inputMicrousdPerMillion: number;
  cachedInputMicrousdPerMillion: number;
  outputMicrousdPerMillion: number;
  responseModels: string[];
};
type Policy = {version: string; approvalHash: string; models: Record<string, Rate>};
type Decision = {decision: string; status?: string; used?: number; client_request_id?: string};
type Rpc = (args: Record<string, unknown>) => Promise<Decision>;
const unavailable = () => new AtomicUsageError("AI usage protection is unavailable. Please try again later.");
const integer = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const usd = (input: number, cached: number, output: number, rate: Rate) => {
  const numerator = BigInt(input-cached)*BigInt(rate.inputMicrousdPerMillion)
    + BigInt(cached)*BigInt(rate.cachedInputMicrousdPerMillion)
    + BigInt(output)*BigInt(rate.outputMicrousdPerMillion);
  const value = Number((numerator+BigInt(999999))/BigInt(1000000));
  if (!Number.isSafeInteger(value)) throw unavailable();
  return value;
};
export function readPricingPolicy(raw: string | undefined, allowedModels: string[]): Policy {
  try {
    if(!raw || !allowedModels.length || allowedModels.some(name=>typeof name!=="string" || !name || name.length>128)) throw unavailable();
    const p: unknown = JSON.parse(raw);
    if (!obj(p) || typeof p.version !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(p.version) || !obj(p.models)) throw unavailable();
    const rates: Record<string, Rate> = Object.create(null);
    for (const name of allowedModels) {
      if (!Object.hasOwn(p.models,name)) throw unavailable();
      const r = p.models[name];
      if (!obj(r) || !integer(r.maxInputTokens,1,10000000)
        || !integer(r.inputMicrousdPerMillion,1,1000000000000)
        || !integer(r.outputMicrousdPerMillion,1,1000000000000)
        || !integer(r.cachedInputMicrousdPerMillion,0,r.inputMicrousdPerMillion)
        || !Array.isArray(r.responseModels) || !r.responseModels.length
        || new Set(r.responseModels).size!==r.responseModels.length
        || r.responseModels.some(x => typeof x !== "string" || !x || x.length>128)) throw unavailable();
      rates[name] = r as Rate;
    }
    return {version:p.version,approvalHash:"\\x"+createHash("sha256").update(raw,"utf8").digest("hex"),models:rates};
  } catch { throw unavailable(); }
}

type Prepare = {
  request: Request; accessToken: string; userId: string; eventType: UsageEventType; payload: unknown;
  models: string[]; maxCalls: number; maxOutputTokens: number;
};
export async function prepareAtomicUsage(input: Prepare) {
  const key = process.env.STEPWISE_USAGE_HMAC_KEY;
  if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key) || Buffer.from(key,"base64url").length!==32
    || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw unavailable();
  const requestId = input.request.headers.get("idempotency-key");
  if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new AtomicUsageError("Missing or invalid request identifier.",400);
  }
  const policy = readPricingPolicy(process.env.STEPWISE_AI_COST_POLICY_JSON,input.models);
  const fingerprint = "\\x"+createHmac("sha256",Buffer.from(key,"base64url"))
    .update(JSON.stringify([input.userId,requestId.toLowerCase(),input.eventType,policy.version,policy.approvalHash,input.models,input.payload]))
    .digest("hex");
  const client = createSupabaseServerClient(null);
  const rpc: Rpc = async (args) => {
    const shared={p_request_id:requestId,p_event_type:input.eventType,p_fingerprint:fingerprint};
    const {data,error} = args.p_action==="dispatch"
      ? await client.rpc("stepwise_authorize_ai_dispatch_v2",{...shared,p_actor_id:input.userId,p_guest:false,...args})
      : args.p_action==="record" ? await client.rpc("stepwise_record_ai_call_v2",{...shared,p_actor_id:input.userId,p_guest:false,...args})
      : await client.rpc("stepwise_transition_usage",{...shared,p_user_id:input.userId,...args});
    if (error || !obj(data) || typeof data.decision!=="string") throw unavailable();
    return data as Decision;
  };
  return beginUsageScope({rpc,policy,maxCalls:input.maxCalls,maxOutputTokens:input.maxOutputTokens,
    beforeModeration:async()=>{if(!await getTutorEligibility(input.accessToken)) throw new AtomicUsageError("Tutoring access is not currently approved.",403);}
  });
}
export async function beginUsageScope({rpc,policy,maxCalls,maxOutputTokens,forcedModel,beforeModeration}:{
  rpc:Rpc;policy:Policy;maxCalls:number;maxOutputTokens:number;forcedModel?:string;beforeModeration?:()=>Promise<void>;
}) {
  if (!integer(maxCalls,1,5) || !integer(maxOutputTokens,1,10000) || typeof policy.approvalHash!=="string" || !policy.approvalHash.startsWith("\\x") || !/^[0-9a-f]{64}$/.test(policy.approvalHash.slice(2)) || !Object.keys(policy.models).length) throw unavailable();
  // Reserve a conservative maximum for every permitted subcall, then settle
  // against measured token usage. The pricing policy must pin a verified model
  // context ceiling, response model IDs and rates before enabling paid traffic.
  const estimate = maxCalls*Math.max(...Object.values(policy.models).map(rate=>usd(rate.maxInputTokens,0,maxOutputTokens,rate)));
  if (!integer(estimate,1,1000000000000)) throw unavailable();
  const admitted=await rpc({p_action:"reserve",p_estimate:estimate});
  if (admitted.decision==="replay" || admitted.decision==="conflict") throw new AtomicUsageError("This request was already received. Check your conversation before submitting again.",409);
  if (admitted.decision==="quota_exceeded") throw new AtomicUsageError("You have reached your tutoring usage limit.",429);
  if (admitted.decision==="network_limited") throw new AtomicUsageError("The demo is temporarily busy on this network. Please try later or sign in.",503);
  if (admitted.decision==="budget_exceeded") throw new AtomicUsageError("Tutoring is temporarily at capacity.",503);
  if (admitted.decision!=="reserved") throw unavailable();

  const executionId=randomUUID();
  let used=admitted.used;
  let claimed=false, claimAttempted=false, uncertain=false, inFlight=false, abandoned=false, blocked=false;
  let calls=0, inputTokens=0, outputTokens=0, actual=0;
  let finalizing: Promise<void>|undefined;
  const collect=async(response: unknown, rate: Rate, outputLimit:number, clientRequestId:string, requestId:unknown) => {
    if (!obj(response) || typeof response.model!=="string" || !rate.responseModels.includes(response.model) || !obj(response.usage)) throw unavailable();
    const u=response.usage, p=u.prompt_tokens, c=u.completion_tokens;
    const cached=obj(u.prompt_tokens_details)?u.prompt_tokens_details.cached_tokens??0:0;
    if (!integer(p,0,100000000) || !integer(c,0,100000000) || !integer(cached,0,p)) throw unavailable();
    const cost=usd(p,cached,c,rate);
    const providerId=typeof response.id==="string" && /^[A-Za-z0-9._:-]{1,128}$/.test(response.id)?response.id:null;
    // Persist measured usage before returning the provider result. On failure, never repeat the provider call.
    const providerRequestId=typeof requestId==='string' && /^[A-Za-z0-9._:-]{1,128}$/.test(requestId)?requestId:null;
    const receipt=await rpc({p_execution_id:executionId,p_client_request_id:clientRequestId,p_provider_request_id:providerRequestId,p_action:"record",p_ordinal:calls,p_actual:cost,p_input_tokens:p,p_cached_tokens:cached,p_output_tokens:c,
      p_response_model:response.model,p_provider_response_id:providerId});
    if(receipt.decision!=="recorded" && receipt.decision!=="replay") throw unavailable();
    inputTokens+=p;outputTokens+=c;actual+=cost;
    if (!Number.isSafeInteger(actual)) throw unavailable();
    // Measured overrun is still settled; it must never authorize another subcall.
    if(p>rate.maxInputTokens || c>outputLimit) blocked=true;
  };
  const call=async (create:(p:Record<string,unknown>,o?:unknown)=>Promise<unknown>, params:Record<string,unknown>,options?:unknown) => {
    if (finalizing || uncertain || abandoned || blocked || inFlight || calls>=maxCalls || actual>estimate) throw unavailable();
    if(forcedModel) params={...params,model:forcedModel,max_completion_tokens:Math.min(typeof params.max_completion_tokens==="number"?params.max_completion_tokens:maxOutputTokens,maxOutputTokens)};
    const model=params.model;
    if (typeof model!=="string" || !Object.hasOwn(policy.models,model)) throw unavailable();
    const rate=policy.models[model];
    const output=params.max_completion_tokens??maxOutputTokens;
    if (!integer(output,1,maxOutputTokens) || params.max_tokens!==undefined || (params.n!==undefined && params.n!==1)) throw unavailable();
    // A second, server-side bound covers constructed prompts as well as raw requests.
    // Provider context/pricing ceilings remain separately approved in the database.
    if(Buffer.byteLength(JSON.stringify(params),"utf8")>5_000_000) throw new AtomicUsageError("Tutoring input is too large.",413);
    // Conservative incremental bound; never dispatch a call outside the reserved envelope.
    const nextCeiling=usd(rate.maxInputTokens,0,output,rate);
    if(actual+nextCeiling>estimate) {blocked=true;throw unavailable();}
    inFlight=true;
    let authorized=false;
    try {
      // Each call (including the first claim) needs one fresh database admission.
      // A timeout is ambiguous; do not retry or assume the admission did not occur.
      const priorClaimed=claimed;
      claimAttempted=true;
      const result=await rpc({p_action:"dispatch",p_ordinal:calls+1,p_estimate:nextCeiling,
        p_provider:"openai",p_model:model,p_policy_version:policy.version,p_policy_sha256:policy.approvalHash,p_execution_id:executionId,p_output_limit:output});
      if(result.decision!=="authorized"){
        blocked=true;
        if(["disabled","policy_unavailable","expired","budget_exceeded","limit_exceeded","concurrency_limited","ineligible"].includes(result.decision)){
          claimAttempted=priorClaimed;
          // Known rejection: no provider dispatch occurred for this subcall.
          // Existing measured calls remain eligible for settlement.
          if(result.decision==="ineligible") throw new AtomicUsageError("Tutoring access is not currently approved.",403);
          if(result.decision==="concurrency_limited") throw new AtomicUsageError("You have two tutoring requests still in progress. Please finish one or try again shortly.",429);
          throw new AtomicUsageError("AI tutoring is temporarily unavailable.",503);
        }
        if(!priorClaimed && ["replay","conflict","invalid_state"].includes(result.decision)) abandoned=true;
        else uncertain=true;
        throw unavailable();
      }
      authorized=true;
      claimed=true;
      calls++;
      const clientRequestId=result.client_request_id;
      if(typeof clientRequestId!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientRequestId)) throw unavailable();
      const pending=create({...params,store:false,max_completion_tokens:output,
        ...(params.stream===true?{stream_options:{include_usage:true}}:{})},
        {...(obj(options)&&options.signal?{signal:options.signal}:{}),timeout:45000,maxRetries:0,headers:{'X-Client-Request-Id':clientRequestId}});
      // SDK withResponse exposes the HTTP request ID even for streams; simple test adapters return a Promise.
      const wrapped=typeof (pending as {withResponse?:unknown}).withResponse==='function'
        ? await (pending as unknown as {withResponse:()=>Promise<{data:unknown;request_id?:string}>}).withResponse()
        : {data:await pending,request_id:undefined};
      const response=wrapped.data;
      const providerRequestId=wrapped.request_id??(obj(response)?response._request_id:undefined);
      if (params.stream===true) {
        if (!response || typeof (response as AsyncIterable<unknown>)[Symbol.asyncIterator]!=="function") throw unavailable();
        return (async function*(){
          let eof=false, measured=false;
          try {
            for await (const chunk of response as AsyncIterable<unknown>) {
              if (obj(chunk) && chunk.usage!=null) {
                if (measured) throw unavailable();
                await collect(chunk,rate,output,clientRequestId,providerRequestId);measured=true;
              }
              yield chunk;
            }
            eof=true;
            if (!measured) throw unavailable();
          } catch(error) { uncertain=true;throw error; }
          finally { if(!eof || !measured) uncertain=true;inFlight=false; }
        })();
      }
      await collect(response,rate,output,clientRequestId,providerRequestId);
      inFlight=false;
      return response;
    } catch(error) {
      if((authorized || (claimAttempted && !blocked)) && !abandoned) uncertain=true;
      inFlight=false;
      throw error;
    }
  };
  function finish():Promise<void>{
    if(finalizing) return finalizing;
    finalizing=(async()=>{
      if(abandoned) return;
      const action = !claimAttempted ? "release" : uncertain || inFlight || !claimed ? "uncertain" : "complete";
      const r=await rpc({p_action:action,...(action==="complete"?{p_actual:actual,p_input_tokens:inputTokens,p_output_tokens:outputTokens}:{})});
      if(!["completed","released","uncertain","replay"].includes(r.decision)) throw unavailable();
      if(typeof r.used==="number") used=r.used;
      if(action==="uncertain") throw new AtomicUsageError("Provider usage could not be confirmed. The request is held for reconciliation.");
    })();
    return finalizing;
  }
  function meter(client:OpenAI):OpenAI{
    const resource=client.chat.completions;
    const create=resource.create.bind(resource) as unknown as (p:Record<string,unknown>,o?:unknown)=>Promise<unknown>;
    resource.create=((p:Record<string,unknown>,o?:unknown)=>{
      const governed=governTutorParams(p);
      return safetyCheckedCompletion(
        ()=>call(create,governed,o),
        async(text,signal)=>{await beforeModeration?.();
          if(signal?.aborted) throw unavailable();
          return client.moderations.create({model:"omni-moderation-latest",input:text},{timeout:10000,maxRetries:0,signal});},
        governed,obj(o)&&o.signal instanceof AbortSignal?o.signal:undefined
      );
    }) as unknown as typeof resource.create;
    return client;
  }
  return {call,finish,meter,estimate,get used(){return used;}};
}
export type AtomicUsageScope=Awaited<ReturnType<typeof beginUsageScope>>;

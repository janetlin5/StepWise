import { containsDirectIdentifier, DISTRESS_NOTICE, PRIVACY_NOTICE, TUTOR_BEHAVIOR_POLICY, OUTPUT_POLICY_NOTICE, violatesTutorOutputPolicy, hasExplicitDistress, tutorRequestNotice } from "./studentSafety";

// Teen-safe baseline for all learners. The free text moderation endpoint is a
// second control, not a substitute for age assurance or a full safety program.
const categories = ["harassment","harassment/threatening","hate","hate/threatening","illicit","illicit/violent","self-harm","self-harm/instructions","self-harm/intent","sexual","sexual/minors","violence","violence/graphic"] as const;
const MAX_TEXT = 64_000;
const SAFE_REDIRECT = "I can’t help with that content. Please ask a safe homework question or reach out to a trusted adult if you need help.";
const UNAVAILABLE = "Student safety checks are temporarily unavailable. Please try again later.";
export class StudentSafetyError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
type ObjectValue = Record<string,unknown>;
const object = (value:unknown):value is ObjectValue => !!value && typeof value === "object" && !Array.isArray(value);
type Moderator = (text:string, signal?:AbortSignal)=>Promise<unknown>;

// One trusted server system role; no tools/functions or later privileged turns.
export function governTutorParams(params:ObjectValue):ObjectValue {
  if (params.tools!==undefined || params.tool_choice!==undefined || params.functions!==undefined || params.function_call!==undefined ||
      (params.n!==undefined && params.n!==1) || params.audio!==undefined || params.modalities!==undefined ||
      !Array.isArray(params.messages) || !params.messages.length) throw new StudentSafetyError(UNAVAILABLE,503);
  const messages=params.messages.map((message,index)=>{
    if (!object(message) || (typeof message.role!=="string" || !["system","user","assistant"].includes(message.role))) throw new StudentSafetyError(UNAVAILABLE,503);
    if (message.tool_calls!=null || message.function_call!=null || message.audio!=null) throw new StudentSafetyError(UNAVAILABLE,503);
    if (message.role==="system") {
      if (index!==0 || typeof message.content!=="string") throw new StudentSafetyError(UNAVAILABLE,503);
      return {...message,content:message.content+"\n\n"+TUTOR_BEHAVIOR_POLICY};
    }
    return message;
  });
  if (messages[0].role!=="system") messages.unshift({role:"system",content:TUTOR_BEHAVIOR_POLICY});
  return {...params,messages};
}

export function assertTutorOutput(value:unknown):void {
  if (containsDirectIdentifier(value) || violatesTutorOutputPolicy(value)) throw new StudentSafetyError(OUTPUT_POLICY_NOTICE,422);
}
function assertResponseContract(text:string,params:ObjectValue):void {
  if (object(params.response_format) && params.response_format.type==="json_object") {
    let value:unknown;
    try { value=JSON.parse(text); } catch { throw new StudentSafetyError(UNAVAILABLE,503); }
    if (!object(value)) throw new StudentSafetyError(UNAVAILABLE,503);
  }
}

function decodeStructured(text:string):unknown {
  try { return JSON.parse(text); } catch { return text; }
}
function checkedText(value:unknown):string {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_TEXT) throw new StudentSafetyError(UNAVAILABLE,503);
  return value;
}
function getInput(params:ObjectValue):string {
  if (!Array.isArray(params.messages) || !params.messages.length) throw new StudentSafetyError(UNAVAILABLE,503);
  const parts:string[]=[];
  let total=0;
  for (const msg of params.messages) {
    if (!object(msg)) throw new StudentSafetyError(UNAVAILABLE,503);
    // Fixed developer/system instructions are not the submitted tutoring input.
    // Untrusted history and constructed user prompt are checked on every subcall.
    // Images are not permitted in the pilot until an approved child-safety
    // upload process exists; never send suspected CSAM to generic moderation.
    if (typeof msg.content !== "string") throw new StudentSafetyError("Worksheet image tutoring is not enabled for this pilot.",503);
    if (msg.role === "system" || msg.role === "developer") continue;
    if (msg.role !== "user" && msg.role !== "assistant") throw new StudentSafetyError(UNAVAILABLE,503);
    total += msg.content.length;
    if (total > MAX_TEXT) throw new StudentSafetyError(UNAVAILABLE,503);
    const decoded=decodeStructured(msg.content);
    if (containsDirectIdentifier(msg.content,decoded)) throw new StudentSafetyError(PRIVACY_NOTICE,422);
    if (msg.role === "user") {
      // Route checks alone cannot cover reconstructed history or every subcall.
      // JSON practice requests can contain escaped text; inspect their leaves.
      const pending:unknown[]=[decoded];
      let visited=0;
      while (pending.length) {
        if (++visited>10000) throw new StudentSafetyError(UNAVAILABLE,503);
        const value=pending.pop();
        if (typeof value==="string") {
          if (hasExplicitDistress(value)) throw new StudentSafetyError(DISTRESS_NOTICE,422);
          const notice=tutorRequestNotice(value);
          if (notice) throw new StudentSafetyError(notice,422);
        } else if (value && typeof value==="object") {
          const values=Object.values(value);
          if (values.length+pending.length>10000) throw new StudentSafetyError(UNAVAILABLE,503);
          for (const child of values) pending.push(child);
        }
      }
    }
    parts.push(msg.content);
  }
  return checkedText(parts.join("\n"));
}
function getOutput(response:unknown):string {
  if (!object(response) || !Array.isArray(response.choices) || response.choices.length!==1) throw new StudentSafetyError(UNAVAILABLE,503);
  const choice=response.choices[0];
  if (!object(choice) || !object(choice.message) || choice.finish_reason!=="stop" || choice.message.tool_calls!=null || choice.message.function_call!=null || choice.message.refusal!=null || choice.message.audio!=null || (choice.index!=null && choice.index!==0)) throw new StudentSafetyError(UNAVAILABLE,503);
  return checkedText(choice.message.content);
}
async function assertSafe(moderate:Moderator,text:string,phase:"input"|"output",signal?:AbortSignal) {
  // Decode JSON escapes before screening structured model results. Never log text.
  const decoded=decodeStructured(text);
  if (signal?.aborted) throw new StudentSafetyError(UNAVAILABLE,503);
  if (phase==="output") { assertTutorOutput(text); assertTutorOutput(decoded); }
  else if (containsDirectIdentifier(text,decoded)) throw new StudentSafetyError(PRIVACY_NOTICE,422);
  const normalized=typeof decoded==="string"?decoded:JSON.stringify(decoded);
  let response:unknown;
  try { response=await moderate(checkedText(normalized),signal); } catch { throw new StudentSafetyError(UNAVAILABLE,503); }
  if (signal?.aborted) throw new StudentSafetyError(UNAVAILABLE,503);
  if (!object(response) || !Array.isArray(response.results) || response.results.length!==1) throw new StudentSafetyError(UNAVAILABLE,503);
  const result=response.results[0];
  if (!object(result) || typeof result.flagged!=="boolean" || !object(result.categories)) throw new StudentSafetyError(UNAVAILABLE,503);
  const flags=result.categories;
  // New flags are denied too; missing/null scores for text cannot be interpreted as safe.
  if (categories.some(key=>typeof flags[key]!=="boolean") || Object.values(flags).some(value=>typeof value!=="boolean")) throw new StudentSafetyError(UNAVAILABLE,503);
  if (result.flagged || Object.values(flags).some(Boolean)) {
    const distress=phase==="input" && flags["self-harm/intent"]===true;
    throw new StudentSafetyError(distress?DISTRESS_NOTICE:SAFE_REDIRECT,422);
  }
}

// Compose outside the atomic usage adapter. A moderation rejection before
// generation releases an unclaimed reservation; a rejection after generation
// still settles measured usage. No blocked output is returned to route code.
export async function safetyCheckedCompletion(
  generate:()=>Promise<unknown>, moderate:Moderator, params:ObjectValue, signal?:AbortSignal
):Promise<unknown> {
  await assertSafe(moderate,getInput(params),"input",signal);
  if (signal?.aborted) throw new StudentSafetyError(UNAVAILABLE,503);
  const response=await generate();
  if (params.stream!==true) {
    const output=getOutput(response);
    assertResponseContract(output,params);
    await assertSafe(moderate,output,"output",signal);
    return response;
  }
  if (!response || typeof (response as AsyncIterable<unknown>)[Symbol.asyncIterator]!=="function") throw new StudentSafetyError(UNAVAILABLE,503);
  // Buffer until complete. Consume the whole metered stream (including usage)
  // before screening or releasing any text. Never expose an unsafe prefix.
  const chunks:unknown[]=[];
  let text="", finish:unknown, exceeded=false;
  for await (const chunk of response as AsyncIterable<unknown>) {
    if (!object(chunk) || !Array.isArray(chunk.choices) || chunk.choices.length>1) { exceeded=true; continue; }
    for(const choice of chunk.choices) {
      if (finish!=null || !object(choice) || (choice.index!=null && choice.index!==0) || !object(choice.delta) || choice.delta.tool_calls!=null || choice.delta.function_call!=null || choice.delta.refusal!=null || choice.delta.audio!=null) { exceeded=true; continue; }
      if (choice.finish_reason != null) finish=choice.finish_reason;
      if (choice.delta.content!=null) {
        if (typeof choice.delta.content!=="string" || text.length+choice.delta.content.length>MAX_TEXT) exceeded=true;
        if (!exceeded) text+=choice.delta.content as string;
      }
    }
    if (chunks.length>=4096) exceeded=true;
    if (!exceeded) chunks.push(chunk);
  }
  if (signal?.aborted || exceeded || finish!=="stop") throw new StudentSafetyError(UNAVAILABLE,503);
  assertResponseContract(text,params);
  await assertSafe(moderate,checkedText(text),"output",signal);
  return (async function*(){ for (const chunk of chunks) yield chunk; })();
}

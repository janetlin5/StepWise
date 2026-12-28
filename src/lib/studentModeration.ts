import { containsDirectIdentifier, DISTRESS_NOTICE, PRIVACY_NOTICE } from "./studentSafety";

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
    parts.push(msg.content);
  }
  return checkedText(parts.join("\n"));
}
function getOutput(response:unknown):string {
  if (!object(response) || !Array.isArray(response.choices) || response.choices.length!==1) throw new StudentSafetyError(UNAVAILABLE,503);
  const choice=response.choices[0];
  if (!object(choice) || !object(choice.message) || choice.finish_reason!=="stop") throw new StudentSafetyError(UNAVAILABLE,503);
  return checkedText(choice.message.content);
}
async function assertSafe(moderate:Moderator,text:string,phase:"input"|"output",signal?:AbortSignal) {
  // Decode JSON escapes before screening structured model results. Never log text.
  const decoded=decodeStructured(text);
  if (containsDirectIdentifier(decoded)) throw new StudentSafetyError(phase==="input"?PRIVACY_NOTICE:SAFE_REDIRECT,422);
  const normalized=typeof decoded==="string"?decoded:JSON.stringify(decoded);
  let response:unknown;
  try { response=await moderate(checkedText(normalized),signal); } catch { throw new StudentSafetyError(UNAVAILABLE,503); }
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
    await assertSafe(moderate,getOutput(response),"output",signal);
    return response;
  }
  if (!response || typeof (response as AsyncIterable<unknown>)[Symbol.asyncIterator]!=="function") throw new StudentSafetyError(UNAVAILABLE,503);
  // Buffer until complete. Consume the whole metered stream (including usage)
  // before screening or releasing any text. Never expose an unsafe prefix.
  const chunks:unknown[]=[];
  let text="", finish:unknown, exceeded=false;
  for await (const chunk of response as AsyncIterable<unknown>) {
    if (!object(chunk) || !Array.isArray(chunk.choices)) { exceeded=true; continue; }
    for(const choice of chunk.choices) {
      if (!object(choice) || !object(choice.delta)) { exceeded=true; continue; }
      if (choice.finish_reason != null) finish=choice.finish_reason;
      if (choice.delta.content!=null) {
        if (typeof choice.delta.content!=="string" || text.length+choice.delta.content.length>MAX_TEXT) exceeded=true;
        if (!exceeded) text+=choice.delta.content as string;
      }
    }
    if (chunks.length>=4096) exceeded=true;
    if (!exceeded) chunks.push(chunk);
  }
  if (exceeded || finish!=="stop") throw new StudentSafetyError(UNAVAILABLE,503);
  await assertSafe(moderate,checkedText(text),"output",signal);
  return (async function*(){ for (const chunk of chunks) yield chunk; })();
}

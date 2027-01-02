import { isTutorConfusion, isTutorExplanationRequest, isTutorReexplanationRequest } from "./tutorTurnIntent";
import type { TutoringMode, TutoringSignals } from "./tutoringState";

export type SupportLevel = "tiny" | "bigger" | "similar_example" | "explain_concept" | "visual_model" | "reveal_next_step";
export const REEXPLAIN_PROMPT = "Explain this a different way.";
const STRATEGIES = ["concept", "parallel_example", "visual_model", "micro_step"] as const;
export type SupportStrategy = typeof STRATEGIES[number];
export type SupportPlan = Readonly<{strategy: SupportStrategy; guidance: string}>;
const STRATEGY_GUIDANCE: Record<SupportStrategy,string> = {
  concept: "Explain the specific idea in plain language, including why the operation or rule works.",
  parallel_example: "Use a short parallel worked example with different givens, then connect one step back to the active problem. Never solve the target in the example.",
  visual_model: "Use an accurate text-based representation, such as a balance, number line, grouped quantities, labeled parts or a short table, only if it fits the concept. Otherwise use a concrete analogy. Do not invent a diagram, image, graph values or unsupported givens.",
  micro_step: "Demonstrate one smaller substep with the necessary intermediate reasoning, then let the student continue. Do not restart or give the full solution.",
};
const LEVEL_STRATEGY: Record<SupportLevel,SupportStrategy> = {
  tiny:"micro_step",bigger:"micro_step",similar_example:"parallel_example",explain_concept:"concept",visual_model:"visual_model",reveal_next_step:"micro_step",
};
export function isSupportStrategy(value:unknown):value is SupportStrategy {
  return typeof value === "string" && STRATEGIES.includes(value as SupportStrategy);
}

/** Reuse only a prior server-selected strategy from the same stored problem. */
export function priorSupportStrategy(thread:unknown, storedPin:string|null, problem:string):SupportStrategy|undefined {
  if (!storedPin || storedPin !== problem.trim() || !thread || typeof thread !== "object" || Array.isArray(thread)) return undefined;
  const entry=(thread as {supportStrategy?:unknown}).supportStrategy;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
  const record=entry as {version?:unknown;strategy?:unknown};
  return record.version==="support-v1" && isSupportStrategy(record.strategy) ? record.strategy : undefined;
}

/** Pacing and preferences are not learning evidence. Never override answer checking or practice generation. */
export function selectSupportPlan(mode:TutoringMode, message:string, signals:TutoringSignals, level?:SupportLevel, prior?:SupportStrategy):SupportPlan|null {
  if (mode === "check_work" || mode === "generate_practice") return null;
  // Explicit UI selection must never be automatically escalated.
  if (mode === "hint" && level && Object.hasOwn(LEVEL_STRATEGY,level)) {
    return {strategy:LEVEL_STRATEGY[level],guidance:"The selected hint level is the student's explicit preference. Honor it over inferred pacing or escalation. Never give more help than requested. An example must use a different problem."};
  }
  if (mode === "next_step") return {strategy:"micro_step",guidance:"Show the next actionable step directly, without requiring a guess first. Do not reveal the full solution."};
  const repeated = (signals.hintRequests ?? 0) >= 2 || (signals.incorrectAttempts ?? 0) >= 2;
  const different = isTutorReexplanationRequest(message);
  const confused = isTutorConfusion(message);
  // A concrete why/how question needs a direct answer, even after difficulty.
  if (!different && /^(?:(?:please|can you|could you)\s+)*(?:why\b|how (?:did|do|does|can|should|is|are)\b|explain\b|show (?:me )?(?:why|how)\b)/i.test(message.trim())) {
    return {strategy:"concept",guidance:"Answer the specific why/how question directly before inviting the student to apply the idea. Do not substitute a quiz for an explanation."};
  }
  if (different || (confused && (repeated || prior)) || (mode === "hint" && repeated)) {
    const strategy = isSupportStrategy(prior) ? STRATEGIES[(STRATEGIES.indexOf(prior)+1)%STRATEGIES.length] : "parallel_example";
    return {strategy,guidance:"Change the approach, not just the wording. "+STRATEGY_GUIDANCE[strategy]+" Address the same point of confusion. Repeated difficulty is a pacing cue, not a diagnosis. At most one optional focused question."};
  }
  if (confused) return {strategy:"concept",guidance:"Acknowledge confusion briefly and explain one concrete idea before asking one optional focused question. Do not require the student to identify what they do not understand before offering help."};
  if (isTutorExplanationRequest(message)) return {strategy:"concept",guidance:"Answer the specific why/how question directly before inviting the student to apply the idea. Do not substitute a quiz for an explanation."};
  if (mode === "hint") return {strategy:"micro_step",guidance:"Offer one small, actionable hint without giving the answer."};
  return null;
}

export function resolveSupportGuidance(mode:TutoringMode, message:string, signals:TutoringSignals, level?:SupportLevel, prior?:SupportStrategy):string|null {
  return selectSupportPlan(mode,message,signals,level,prior)?.guidance??null;
}

/**
 * Exact opt-in parallel example for a trusted active problem. Never solve the
 * target, infer an intermediate step, or interpret arbitrary student text.
 */
export function buildLinearParallelExample(problem: string, message: string, mode: TutoringMode, level?: SupportLevel): string | null {
  if (mode !== "hint" || level !== "similar_example" || message !== "Show me a similar example before I try this one.") return null;
  const match = /^solve(?:[ \t]+for[ \t]+([xy]))?[ \t]*:?[ \t]+([+-]?\d{0,6})([xy])(?:[ \t]*([+-])[ \t]*(\d{1,6}))?[ \t]*=[ \t]*([+-]?\d{1,6})\.?$/i.exec(problem.trim().replace(/([+-]?\d{1,6})[ \t]+([xy])/gi, "$1$2"));
  if (!match) return null;
  const [, named, rawA, variable, sign, rawB, rawC] = match;
  if (named && named.toLowerCase() !== variable.toLowerCase()) return null;
  const a = rawA === "" || rawA === "+" ? 1 : rawA === "-" ? -1 : Number(rawA);
  const b = rawB ? (sign === "-" ? -1 : 1) * Number(rawB) : 0;
  const c = Number(rawC);
  if (!a || (a === 1 && b === 0)) return null;
  const exampleA = a < 0 ? -2 : 2;
  const exampleB = b < 0 ? -3 : b > 0 ? 3 : 0;
  // Ensure the example has a different solution and, when relevant, numbers.
  const value = [4, 5, 6].find(n => a * n + b !== c && exampleA * n + exampleB !== c)!;
  const exampleC = exampleA * value + exampleB;
  const eq = `${exampleA}n${exampleB > 0 ? " + 3" : exampleB < 0 ? " - 3" : ""} = ${exampleC}`;
  const steps = exampleB
    ? ` ${exampleB > 0 ? "Subtract" : "Add"} 3 on both sides to get ${exampleA}n = ${exampleA * value}. Divide both sides by ${exampleA} to get n = ${value}.`
    : ` Divide both sides by ${exampleA} to get n = ${value}.`;
  return `Try this separate example: ${eq}.${steps} Now apply the same idea to your own equation — what operation would you undo first?`;
}

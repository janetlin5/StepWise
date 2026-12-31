import { isTutorConfusion, isTutorExplanationRequest } from "./tutorTurnIntent";
import type { TutoringMode, TutoringSignals } from "./tutoringState";

export type SupportLevel = "tiny" | "bigger" | "similar_example" | "explain_concept" | "reveal_next_step";

/** Coaching preferences and difficulty signals never establish learning evidence. */
export function resolveSupportGuidance(mode: TutoringMode, message: string, signals: TutoringSignals, level?: SupportLevel): string | null {
  if (mode === "check_work" || mode === "generate_practice") return null;
  if (mode === "hint" && level) {
    return "The selected hint level is the student's explicit preference. Honor it over inferred pacing or escalation. Never give more help than requested. An example must use a different problem.";
  }
  if (mode === "next_step") return "Show the next actionable step directly, without requiring a guess first. Do not reveal the full solution.";
  const repeated = (signals.hintRequests ?? 0) >= 2 || (signals.incorrectAttempts ?? 0) >= 2;
  if (isTutorConfusion(message)) {
    return repeated
      ? "Repeated help or difficulty is a pacing cue only. Change the approach: give a short parallel worked example or demonstrate one micro-step, then let the student try. Do not repeat the same question or infer a misconception. At most one optional focused question."
      : "Acknowledge confusion briefly and explain one concrete idea before asking one optional focused question. Do not require the student to identify what they do not understand before offering help.";
  }
  if (isTutorExplanationRequest(message)) return "Answer the specific why/how question directly before inviting the student to apply the idea. Do not substitute a quiz for an explanation.";
  if (mode === "hint" || repeated) return repeated
    ? "Change the scaffolding: demonstrate a small analogous step or provide a concrete worked micro-step, then offer one focused prompt. Do not repeat the same question."
    : "Offer one small, actionable hint without giving the answer.";
  return null;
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

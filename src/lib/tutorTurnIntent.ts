import { hasProposedNumericAnswer } from "./answerCheckIntent";
import { isNumericAssignment } from "./answerExpression";
import type { TutoringMode } from "./tutoringState";

export function isTutorExplanationRequest(text: string): boolean {
  return /\bwhy\b|\bexplain\b|walk me through|show (?:me )?(?:why|how)|\bhow (?:did|do|does|can|should|is|are)\b|\b(?:what (?:is|are|does)|reasoning|understand|confused)\b/i.test(text);
}

export function isTutorReexplanationRequest(text: string): boolean {
  return /\b(?:explain (?:it |this |that )?(?:differently|another way|a different way|in (?:a different|another) way)|(?:show|teach) (?:me )?(?:another|a different) way|(?:that|this|your explanation) (?:didn['’]t|did not|doesn['’]t|does not) (?:help|make sense|work)|(?:still (?:don['’]t|do not) (?:understand|get it)|still (?:stuck|confused)))\b/i.test(text);
}

export function isTutorConfusion(text: string): boolean {
  return isTutorReexplanationRequest(text) || /\bi (?:don['’]t|do not) (?:know|understand|get it)\b|\bidk\b|\b(?:stuck|confused|lost|not sure|no idea|overwhelmed)\b/i.test(text);
}

/** Require a concrete request to create or try a new exercise, not a topic keyword. */
export function isPracticeRequest(text: string): boolean {
  const value = text.trim();
  if (/^structured app action:\s*practice_this\b/i.test(value)) return true;
  if (/\b(?:don['’]t|do not|not|without|instead of)\b/i.test(value)) return false;
  // A numbered worksheet reference is navigation, not exercise generation.
  if (/#\s*\d+[a-z]?|\b(?:problem|question|number)\s*\d+[a-z]?\b/i.test(value)) return false;
  if (/^(?:(?:can|could|may) (?:we|i|you)\s+|let['’]s\s+)?(?:do|try)\b/i.test(value) &&
      !/\b(?:another|new|similar|harder|easier|practice)\b/i.test(value)) return false;
  // "Do this practice problem" is help with the existing exercise.
  if (/\b(?:this|that|current|existing|same|above|following)\s+(?:\w+\s+){0,3}(?:problem|question|exercise)\b/i.test(value)) return false;
  return /^(?:(?:please|now|okay|ok)[,\s]+)*(?:(?:can|could|would|may) (?:you|i)\s+)?(?:please\s+)?(?:give me|generate|create|make|try|do|let['’]s (?:try|do)|i (?:want|need|would like)(?: to (?:try|do))?)(?:\s+\w+){0,5}\s+(?:problems?|questions?|exercises?|practice)\b/i.test(value)
    || /^(?:(?:can|could|may) i\s+|let['’]s\s+)?(?:try|give me)\s+another(?:\s+one)?[.!?]?$/i.test(value)
    || /^(?:another|(?:a\s+)?(?:harder|easier|similar|new))\s+(?:problem|question|exercise)(?:\s+please)?[.!?]?$/i.test(value);
}

const explicitCheck = /\b(?:check|verify|grade)\s+(?:(?:my|the|this)\s+)?(?:answer|work|solution|equation|sentence|grammar|calculation)\b|\b(?:can|could) you (?:check|verify|grade)\b|\b(?:is (?:this|that|it|my answer) (?:right|correct)|did i get (?:this|it) right|does this (?:work|look right))\b|\bcorrect\?$/i;
const statedAnswer = /^(?:my answer is|the answer is|final answer\s*:?|i got)\s*\S/i;
// Bounded mathematical notation only; never infer grading from length or an '=' embedded in prose.
const bareMath = /^(?!.*[a-z]{2})[\da-z+−–—*/().=\s-]{1,120}$/i;

export function inferTutorTurnMode(text: string, hasProblemContext: boolean): TutoringMode {
  const value = text.trim();
  if (!value) return "general";
  if (explicitCheck.test(value) && !/^(?:please\s+)?(?:explain|show|tell|why|how|what)\b/i.test(value)) return "check_work";
  if (/^(?:what(?:['’]s| is) the )?next step(?: please)?[.!?]?$/i.test(value)) return "next_step";
  if (isTutorExplanationRequest(value) || isTutorConfusion(value)) return "general";
  if (isPracticeRequest(value)) return "generate_practice";
  if (/^(?:(?:please|can you|could you)\s+)?(?:give me (?:a|another) hint|hint(?: please)?)[.!?]?$/i.test(value)) return "hint";
  if (hasProposedNumericAnswer(value) || statedAnswer.test(value) ||
      (isNumericAssignment(value) && /^(?:is\s|i think\s)/i.test(value))) return "check_work";
  // Numbered worksheet verification requires actual mathematical notation.
  if (/\b(?:is|check|verify|correct|right)\b/i.test(value) &&
      /#\s*\d+[a-z]?|\b(?:problem|question|number)\s*\d+[a-z]?/i.test(value) &&
      /[=^]|\\\(|\\\[/.test(value)) return "check_work";
  if (hasProblemContext && (isNumericAssignment(value) ||
      (bareMath.test(value) && /\d/.test(value) && (/=/.test(value) || /^[+−-]?\s*\d+(?:\.\d+)?(?:\s*\/\s*[+−-]?\d+)?[.!?]?$/.test(value))) ||
      /^\(\s*[+−-]?\d+(?:\.\d+)?\s*,\s*[+−-]?\d+(?:\.\d+)?\s*\)[.!?]?$/.test(value))) return "check_work";
  return "general";
}

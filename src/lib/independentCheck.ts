// Server-only assessment primitives. No model, no client mastery assertions.
import { createHash, randomInt } from "node:crypto";
import { equationsEquivalent, gradeExplicitLinearSolve } from "./equationGrading";

export const CHECK_VERSION = "linear-check-v1"; // stable checkpoint ID namespace and legacy format
export const EVIDENCE_VERSION = "linear-check-v2";
export type EquationFamily = "addition" | "multiplication" | "two_step";
export type CheckDifficulty = "standard" | "challenge";
export const CHECK_PENDING = "independent_linear_pending_v1";
export const CHECK_PASSED = "independent_linear_passed_v1";
export const CHECK_REVIEW = "independent_linear_review_v1";
export const CHECK_TYPES = [CHECK_PENDING, CHECK_PASSED, CHECK_REVIEW] as const;
export const CHECK_TTL_MS = 30 * 60 * 1000;

export const sourceFingerprint=(source:string)=>createHash("sha256").update(source).digest("hex");

export function checkpointId(userId: string, sessionId: string): string {
  const hash = createHash("sha256").update(JSON.stringify([CHECK_VERSION,userId.toLowerCase(),sessionId.toLowerCase()])).digest("hex").slice(0,32);
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20)}`;
}

// Only typed canonical integer linear equations with a locally accepted final answer.
export function eligibleSource(problem: string, answer: string): boolean {
  const matched = /^solve(?:\s+for\s+[xy])?\s*:?\s+([+-]?\d{0,6})[xy](?:\s*([+-])\s*(\d{1,6}))?\s*=\s*[+-]?\d{1,6}\.?$/i.exec(problem.trim());
  if (!matched) return false;
  // Already isolated variables do not demonstrate solving an equation.
  if ((matched[1]===""||matched[1]==="+"||Number(matched[1])===1)&&Number(matched[3]??0)===0) return false;
  return gradeExplicitLinearSolve(problem,answer)?.completedProblem === true;
}

export function equationFamily(source: string): EquationFamily | null {
  const m = source.trim().replace(/^solve(?:\s+for\s+[xy])?\s*:?\s+/i,"").replace(/\.$/,"").replace(/\s+/g,"").match(/^([+-]?\d{0,6})([xy])([+-]\d{1,6})?=([+-]?\d{1,6})$/);
  if(!m)return null;
  const a=m[1]===""||m[1]==="+"?1:m[1]==="-"?-1:Number(m[1]), b=Number(m[3]??0);
  return a===0||a===1&&b===0?null:a===1?"addition":b===0?"multiplication":"two_step";
}

export function generateIndependentQuestions(source: string, answer: string, seed = randomInt(0, 1000000), difficulty: CheckDifficulty = "standard"): string[] | null {
  if (!eligibleSource(source,answer)) return null;
  const original = source.trim().replace(/^solve(?:\s+for\s+[xy])?\s*:?\s+/i,"").replace(/\.$/,"");
  const m = original.replace(/\s+/g,"").match(/^([+-]?\d{0,6})([xy])([+-]\d{1,6})?=([+-]?\d{1,6})$/);
  if (!m) return null;
  const a = m[1] === "" || m[1] === "+" ? 1 : m[1] === "-" ? -1 : Number(m[1]);
  const variable = m[2], b = Number(m[3] ?? 0);
  const questions: string[] = [];
  const chosen: string[] = [];
  const roots = difficulty==="challenge"?[-23,-19,-17,-13,-11,-10,10,11,13,17,19,23]:[-9,-7,-5,-4,-3,-2,2,3,4,5,7,9];
  for (let i=0;i<roots.length && questions.length<2;i++) {
    const root=roots[(seed+i)%roots.length];
    const index=questions.length;
    // Different signs and coefficients on the second problem test transfer
    // without changing the assessed operation family.
    const ca=a===1?1:(index===0?(a<0?-1:1):(a<0?1:-1))*((difficulty==="challenge"?7:2)+(seed+i)%5);
    const cb=b===0?0:(index===0?(b<0?-1:1):(b<0?1:-1))*((difficulty==="challenge"?10:2)+(seed+i)%7);
    const cc=ca*root+cb;
    const equation=`${ca===1?"":ca}${variable}${cb>0?` + ${cb}`:cb<0?` - ${-cb}`:""} = ${cc}`;
    const problem=`Solve ${equation}.`;
    if (equationsEquivalent(original,equation)!==false || chosen.some(q=>equationsEquivalent(q,equation)!==false)) continue;
    if (gradeExplicitLinearSolve(problem,`${variable}=${root}`)?.completedProblem!==true) continue;
    chosen.push(equation);questions.push(problem);
  }
  return questions.length===2?questions:null;
}

export function scoreIndependentQuestions(questions: string[], answers: string[]): number | null {
  if (questions.length!==2 || answers.length!==2 || answers.some(a=>typeof a!=="string"||!a.trim()||a.length>200)) return null;
  // A malformed/non-mathematical answer is not a completed assessment.
  const grades=questions.map((q,i)=>gradeExplicitLinearSolve(q,answers[i]));
  if (grades.some(g=>!g)) return null;
  return grades.filter(g=>g?.verdict==="correct"&&g.completedProblem).length;
}

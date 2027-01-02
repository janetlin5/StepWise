// Server-only review identity and exact near-transfer generation.
import { createHash, randomInt } from "node:crypto";
import { generateIndependentQuestions, equationFamily, type EquationFamily } from "./independentCheck";
import { gradeExplicitLinearSolve } from "./equationGrading";

export const REVIEW_VERSION="linear-review-v1";
export const REVIEW_PENDING="independent_linear_review_pending_v1";
export const REVIEW_PASSED="independent_linear_review_passed_v1";
export const REVIEW_RETRY="independent_linear_review_retry_v1";
export const REVIEW_TYPES=[REVIEW_PENDING,REVIEW_PASSED,REVIEW_RETRY] as const;
export const ERROR_PATTERNS=["constant_same_direction","constant_removed_one_side","coefficient_not_removed","constant_not_removed","coefficient_multiplied"] as const;
export type ErrorPattern=typeof ERROR_PATTERNS[number];
export function isErrorPattern(value:unknown):value is ErrorPattern{return ERROR_PATTERNS.includes(value as ErrorPattern);}
export const ERROR_LABELS:Record<ErrorPattern,string>={
  constant_same_direction:"Undoing addition or subtraction",
  constant_removed_one_side:"Balancing both sides",
  coefficient_not_removed:"Undoing multiplication",
  constant_not_removed:"Undoing operations in order",
  coefficient_multiplied:"Undoing multiplication",
};
export function reviewId(user:string,family:EquationFamily,anchor:string){
  const h=createHash("sha256").update(JSON.stringify([REVIEW_VERSION,user.toLowerCase(),family,anchor.toLowerCase()])).digest("hex").slice(0,32);
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20)}`;
}
const samples:Record<EquationFamily,[string,string]>={
  addition:["Solve x+3=4.","x=1"], multiplication:["Solve 2x=2.","x=1"], two_step:["Solve 3x+2=5.","x=1"],
};
export function canonicalReviewQuestion(question:string):string|null{
  if(equationFamily(question))return question;
  const m=/^Solve ([+-]?\d{1,6}) = (.+)\.$/.exec(question);
  if(!m)return null;
  const canonical=`Solve ${m[2]} = ${m[1]}.`;
  return equationFamily(canonical)?canonical:null;
}
export function generateReviewQuestions(family:EquationFamily,seed=randomInt(0,1000000)):string[]|null{
  // One canonical example and one with reversed equality and a changed
  // variable. This measures near transfer, not general problem-solving.
  const [source,answer]=samples[family];
  const qs=generateIndependentQuestions(source,answer,seed,"standard");
  if(!qs)return null;
  const m=/^Solve (.+) = ([+-]?\d+)\.$/.exec(qs[1]);
  if(!m)return null;
  const reversed=`Solve ${m[2]} = ${m[1].replace(/x/g,"y")}.`;
  const canonical=canonicalReviewQuestion(reversed);
  if(!canonical||equationFamily(canonical)!==family)return null;
  // Validate exact solvability after rewriting; no model is involved.
  const c=canonical.replace(/\s+/g,"").match(/^Solve(-?\d*)([xy])([+-]\d+)?=(-?\d+)\.$/);
  if(!c)return null;
  const root=(Number(c[4])-Number(c[3]??0))/(c[1]===""?1:Number(c[1]));
  if(!Number.isInteger(root)||gradeExplicitLinearSolve(reversed,`y=${root}`)?.completedProblem!==true)return null;
  return [qs[0],reversed];
}
export function observedReviewError(questions:string[],answers:string[]):ErrorPattern|undefined{
  const found=new Set<ErrorPattern>();
  for(let i=0;i<questions.length;i++){
    const canonical=canonicalReviewQuestion(questions[i]);
    const code=canonical?gradeExplicitLinearSolve(canonical,answers[i])?.observedError:undefined;
    if(isErrorPattern(code))found.add(code);
  }
  // Only a uniquely observed signature; never diagnose a mental state.
  return found.size===1?[...found][0]:undefined;
}

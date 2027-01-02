// Public guided practice only. No student inputs, evidence, storage or network.
// Never import server assessment keys or server-side identity helpers.
import type { EquationFamily } from "./independentCheck";
import { practiceStarter, STARTER_VARIANTS } from "./practiceStarters";

export type ReinforcementSkill = EquationFamily | "modeling" | "calculation";
export type ReinforcementStep = Readonly<{
  context: string;
  prompt: string;
  choices: readonly string[];
  correct: number;
  feedback: readonly string[];
  explanation: string;
}>;
export const REINFORCEMENT_LABELS: Record<ReinforcementSkill,string> = {
  addition: "Balance addition and subtraction",
  multiplication: "Undo multiplication",
  two_step: "Combine inverse operations",
  modeling: "Translate a situation into an equation",
  calculation: "Solve and verify a word problem",
};

function item(context:string,prompt:string,correct:string,wrong:[string,string],hints:[string,string],explanation:string,position:number):ReinforcementStep {
  const choices=[...wrong],feedback=[...hints];
  choices.splice(position,0,correct);
  feedback.splice(position,0,explanation);
  return {context,prompt,choices,correct:position,feedback,explanation};
}
function equationSteps(family:EquationFamily,variant:number):ReinforcementStep[]|null {
  const context=practiceStarter(family,false,variant);
  const match=context?.match(/^Solve (-?\d*)([xy])(?: ([+-]) (\d+))? = (-?\d+)\.$/);
  if(!context||!match)return null;
  const a=match[1]===""?1:Number(match[1]), x=match[2];
  const b=match[4]?Number(match[4])*(match[3]==="-"?-1:1):0;
  const c=Number(match[5]),root=(c-b)/a;
  if(!a||!Number.isInteger(root))return null;
  const magnitude=Math.abs(b), inverse=b>0?"Subtract":"Add", same=b>0?"Add":"Subtract";
  const first=b!==0
    ?item(context,"Which move removes the constant while keeping both sides equal?",
      `${inverse} ${magnitude} on both sides`,[`${same} ${magnitude} on both sides`,`${inverse} ${magnitude} on the left only`],
      ["Use the opposite operation to cancel the constant.","An equation stays balanced only when the same operation is applied to both sides."],
      `That gives ${a===1?"":a}${x} = ${c-b}.`,variant%3)
    :item(context,"Which move isolates the variable?",
      `Divide both sides by ${a}`,[`Multiply both sides by ${a}`,`Subtract ${a} from both sides`],
      ["Multiplying again does not undo this coefficient.","The coefficient is a factor, not an added constant."],
      `Dividing both sides by ${a} leaves ${x} = ${root}.`,variant%3);
  // Multiplication's first prompt already demonstrates the solution. The next
  // prompt checks substitution, rather than claiming to be a fresh assessment.
  const second=a===1||b===0
    ?item(context,"Which substitution keeps the original equality true?",
      `${x} = ${root}`,[`${x} = ${root+1}`,`${x} = ${root-1}`],
      ["Substitute this value into the original equation and compare both sides.","Check that the original left and right sides are equal."],
      `Substituting ${root} gives ${a} × (${root}) ${b<0?"−":"+"} ${Math.abs(b)} = ${c}.`,(variant+1)%3)
    :item(`${a}${x} = ${c-b}`,"What value isolates the variable after undoing the coefficient?",
      `${x} = ${root}`,[`${x} = ${root+1}`,`${x} = ${root-1}`],
      ["Divide both sides by the coefficient, rather than guessing a nearby value.","Use division and check by multiplication."],
      `Divide both sides by ${a}: ${x} = ${root}. Substitution gives ${a} × (${root}) ${b<0?"−":"+"} ${Math.abs(b)} = ${c}.`,(variant+1)%3);
  return [first,second];
}
function appliedSteps(skill:"modeling"|"calculation",variant:number):ReinforcementStep[] {
  return [0,1].map(index=>{
    const a=2+(variant+index)%5,root=4+(variant+index)%9;
    const b=Math.min(3+(variant+2*index)%7,a*root-1);
    const c=index===0?a*root+b:a*root-b;
    const context=index===0
      ?`A club pays a $${b} fee and $${a} per notebook. It pays $${c} total. How many notebooks did it buy?`
      :`There are ${a} equal bags of counters. ${b} counters are removed from the combined supply and ${c} remain. How many were in each bag originally?`;
    const model=`${a}x ${index===0?"+":"−"} ${b} = ${c}`;
    if(skill==="modeling")return item(context,"Let x represent the quantity requested. Which equation describes the original situation?",
      model,[`${a}x ${index===0?"−":"+"} ${b} = ${c}`,`x ${index===0?"+":"−"} ${b} = ${c}`],
      [index===0?"The fee is added to the cost of notebooks.":"Counters are removed, so subtract the number removed.","Include the number of equal groups or the cost per notebook."],
      index===0?"The total is the per-notebook cost times the number of notebooks, plus the fee.":"The remaining total is the original combined quantity minus the counters removed.",(variant+index)%3);
    return item(`${context} Original model: ${model}.`,"What value of x satisfies the equation?",String(root),[String(root+1),String(root-1)],
      ["Undo the constant, then divide by the coefficient.","Substitute the proposed value into the original model to check it."],
      `Undo the constant to get ${a}x = ${a*root}, then divide by ${a}: x = ${root}.`,(variant+index)%3);
  });
}
export function buildReinforcement(skill:ReinforcementSkill,variant:number):ReinforcementStep[]|null {
  if(!Number.isInteger(variant)||variant<0||variant>=STARTER_VARIANTS||!Object.hasOwn(REINFORCEMENT_LABELS,skill))return null;
  if(skill==="modeling"||skill==="calculation")return appliedSteps(skill,variant);
  const first=equationSteps(skill,(variant+23)%STARTER_VARIANTS),second=equationSteps(skill,(variant+24)%STARTER_VARIANTS);
  return first&&second?[...first,...second]:null;
}

// Public, non-assessment examples: a bounded arithmetic rotation, not student data.
import type {EquationFamily} from "./independentCheck";
export const STARTER_VARIANTS=60;
export function practiceStarter(family:EquationFamily, challenge:boolean, variant:number):string|null {
  if(!Number.isInteger(variant)||variant<0||variant>=STARTER_VARIANTS||
     !["addition","multiplication","two_step"].includes(family)||challenge&&family!=="two_step")return null;
  const group=Math.floor(variant/15), sign=variant%2===0?1:-1;
  const root=sign*((challenge?11:2)+variant%15);
  const a=family==="addition"?1:sign*((challenge?7:2)+group);
  const b=family==="multiplication"?0:-sign*((challenge?12:3)+group);
  const variable=group%2===0?"x":"y";
  return `Solve ${a===1?"":a}${variable}${b>0?` + ${b}`:b<0?` - ${-b}`:""} = ${a*root+b}.`;
}

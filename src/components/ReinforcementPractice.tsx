"use client";

import {useRef,useState} from "react";
import {buildReinforcement,REINFORCEMENT_LABELS,type ReinforcementSkill} from "@/lib/reinforcementPractice";

export default function ReinforcementPractice({skill,variant,disabled=false}:{skill:ReinforcementSkill;variant:number;disabled?:boolean}){
  const steps=buildReinforcement(skill,variant);
  const [open,setOpen]=useState(false);
  const [index,setIndex]=useState(0);
  const [selected,setSelected]=useState<number|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const step=steps?.[index];
  const correct=!!step&&selected===step.correct;
  if(!steps)return null;
  function close(){
    setOpen(false);setIndex(0);setSelected(null);heading.current?.focus();
  }
  function advance(){
    if(!correct)return;
    setIndex(i=>i+1);setSelected(null);
    heading.current?.focus();
  }
  return <section className="mt-3 rounded-xl border border-slate-200 bg-white p-3" aria-label={REINFORCEMENT_LABELS[skill]}>
    <h4 ref={heading} tabIndex={-1} className="font-medium text-slate-900 outline-none">{REINFORCEMENT_LABELS[skill]}</h4>
    {!open?<><p className="mt-1 text-sm text-slate-600">Practice two guided examples here without using an AI turn.</p>
      <button type="button" disabled={disabled} onClick={()=>{setOpen(true);heading.current?.focus();}} className="mt-2 rounded-lg border border-cyan-800 px-3 py-2 text-sm font-medium text-cyan-900 disabled:opacity-50">Start guided reinforcement</button></>:
      <div className="mt-3 space-y-2">
        {step?<>
          <p className="text-xs text-slate-500">Step {index+1} of {steps.length}</p>
          <p className="font-medium text-slate-900">{step.context}</p>
          <p className="text-sm text-slate-700">{step.prompt}</p>
          <div className="flex flex-col gap-2" role="group" aria-label="Choose an answer">
            {step.choices.map((choice,i)=><button key={choice} type="button" disabled={disabled||correct} aria-pressed={selected===i}
              onClick={()=>setSelected(i)} className={`rounded-lg border px-3 py-2 text-left text-sm ${selected===i?"border-cyan-800 bg-cyan-50 font-medium":"border-slate-200 bg-white"}`}>{choice}</button>)}
          </div>
          {selected!==null&&<p role="status" className={`text-sm ${correct?"text-cyan-900":"text-slate-700"}`}>{correct?"Correct. ":"Try again. "}{step.feedback[selected]}</p>}
          {correct&&<button type="button" disabled={disabled} onClick={advance} className="rounded-lg bg-cyan-800 px-3 py-2 text-sm font-medium text-white">{index===steps.length-1?"Finish guided practice":"Continue"}</button>}
        </>:<p role="status" className="text-sm text-cyan-900">Guided practice complete. Try an independent check when available to see what you can do without this guidance.</p>}
        <button type="button" onClick={close} className="block text-sm font-medium text-cyan-800 underline">{step?"Close guided practice":"Done"}</button>
      </div>}
    <p className="mt-2 text-xs text-slate-500">Guided only. No progress is saved and no mastery credit is awarded.</p>
  </section>;
}

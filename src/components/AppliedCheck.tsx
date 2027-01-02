"use client";
import {useEffect,useRef,useState} from "react";
import {supabase} from "@/lib/supabaseClient";
import ReinforcementPractice from "./ReinforcementPractice";
import type {MasteryProgress} from "@/lib/masteryEvidence";
import type {TransferSummary} from "@/lib/transferCheck";

type Question={prompt:string;unit:string};
type Pending={status:"pending";checkId:string;attempt:string;items:Question[]};
type Completed={status:"completed";modelScore:number;answerScore:number;items:(Question&{model:string;answer:number;modelCorrect:boolean;answerCorrect:boolean})[]};
const blank=()=>[{model:"",answer:""},{model:"",answer:""}];
export default function AppliedCheck({owner,summary,variant=0,onProgress}:{owner:string;summary:TransferSummary;variant?:number;onProgress:(progress:MasteryProgress)=>void}){
 const [pending,setPending]=useState<Pending|null>(null),[result,setResult]=useState<Completed|null>(null);
 const [answers,setAnswers]=useState(blank),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [refreshNeeded,setRefreshNeeded]=useState(false);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
 async function act(body:object){
   if(active.current)return;
   const controller=new AbortController();active.current=controller;setBusy(true);setMessage("");
   const timer=setTimeout(()=>controller.abort(),12000);
   try{
    const {data:{session}}=await supabase.auth.getSession();
    if(session?.user.id!==owner)throw new Error("Sign in again to continue.");
    const response=await fetch("/api/transfer-check",{method:"POST",headers:{Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:controller.signal});
    const data=await response.json();
    if(controller.signal.aborted)return;
    if(data.status==="expired"){setPending(null);setAnswers(blank());setMessage("This check expired. Start again for new problems.");return;}
    if(!response.ok||data.safetyNotice){
      if(response.status===409){setPending(null);setAnswers(blank());}
      throw new Error(data.message||"Applied practice is unavailable. Try again.");
    }
    if(data.status==="pending"){setPending(data);setAnswers(blank());setResult(null);}
    else if(data.status==="completed"){setPending(null);setAnswers(blank());setResult(data);setRefreshNeeded(true);
      try{const refreshed=await fetch("/api/mastery-check",{headers:{Authorization:`Bearer ${session.access_token}`},cache:"no-store",signal:controller.signal});if(refreshed.ok){const progress=await refreshed.json();if(!controller.signal.aborted&&Array.isArray(progress.families)&&progress.transfer){onProgress(progress);setRefreshNeeded(false);}}}catch{/* Result was saved; do not present stale availability. */}}
    else throw new Error("Applied practice is unavailable.");
   }catch(e){if(active.current===controller)setMessage(controller.signal.aborted?"Request timed out. Try again.":e instanceof Error?e.message:"Applied practice is unavailable.");}
   finally{clearTimeout(timer);if(active.current===controller){active.current=null;setBusy(false);}}
 }
 const canStart=!refreshNeeded&&(summary.status==="available"||summary.status==="pending"||summary.status==="completed");
 return <section className="mt-4 rounded-2xl border border-slate-200 p-4" aria-label="Applied understanding">
   <h3 className="font-semibold text-slate-900">Apply what you learned</h3>
   <p className="mt-1 text-sm text-slate-600">Turn two everyday situations into equations, then solve them. Modeling and calculating are checked separately.</p>
   {!pending&&!result&&<>
     {summary.status==="not_ready"?<p className="mt-2 text-sm text-slate-600">Complete a recent successful two-step equation check to unlock this activity.</p>:summary.status==="unavailable"?<p className="mt-2 text-sm text-slate-600">Applied check status is unavailable. Refresh to try again.</p>:null}
     {summary.status==="completed"&&!refreshNeeded&&<p className="mt-2 text-sm font-medium text-slate-900">Current check: {summary.modelScore} of 2 models · {summary.answerScore} of 2 calculations</p>}
     {canStart&&<button type="button" disabled={busy} onClick={()=>void act({action:"start"})} className="mt-3 rounded-xl bg-cyan-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{summary.status==="completed"?"View results":summary.status==="pending"?"Resume applied check":"Start applied check"}</button>}
   </>}
   {pending&&<form className="mt-3 space-y-4" onSubmit={e=>{e.preventDefault();void act({action:"submit",checkId:pending.checkId,attempt:pending.attempt,responses:answers});}}>
    <p className="text-sm text-slate-600">Use x for the quantity asked for. Write the original equation before rearranging it, and enter the numerical answer separately. Use * or multiplication by juxtaposition, / for division, and parentheses if needed.</p>
    {pending.items.map((item,i)=><fieldset key={i} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <legend className="px-1 text-sm font-semibold">Problem {i+1}</legend>
      <p className="text-sm text-slate-900">{item.prompt}</p>
      <label className="block text-sm font-medium">Original equation<input required disabled={busy} maxLength={160} autoComplete="off" value={answers[i].model} onChange={e=>setAnswers(old=>old.map((a,j)=>j===i?{...a,model:e.target.value}:a))} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2"/></label>
      <label className="block text-sm font-medium">Answer ({item.unit})<input required disabled={busy} maxLength={32} autoComplete="off" inputMode="numeric" value={answers[i].answer} onChange={e=>setAnswers(old=>old.map((a,j)=>j===i?{...a,answer:e.target.value}:a))} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2"/></label>
    </fieldset>)}
    <button type="submit" disabled={busy} className="rounded-xl bg-cyan-800 px-4 py-2 text-sm text-white disabled:opacity-50">Check both problems</button>
    <button type="button" disabled={busy} onClick={()=>{setPending(null);setAnswers(blank());}} className="ml-2 text-sm text-slate-700">Close check</button>
   </form>}
   {result&&<div className="mt-3 space-y-3" role="status">
     <p className="font-medium text-slate-900">Modeling: {result.modelScore} of 2 · Calculation: {result.answerScore} of 2</p>
     {result.modelScore<2&&<p className="text-sm text-slate-700">Practice identifying the unknown, the given quantities, and their relationship before solving.</p>}
     {result.answerScore<2&&<p className="text-sm text-slate-700">Practice solving the equation and substituting your answer to check the result.</p>}
     {result.items.map((item,i)=><div key={i} className="rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
       <p className="font-medium text-slate-900">{item.prompt}</p>
       <p className="mt-1">Model: {item.modelCorrect?"Correct":"Needs practice"} · Calculation: {item.answerCorrect?"Correct":"Needs practice"}</p>
       <p className="mt-1">One valid original model: <span className="font-mono">{item.model}</span></p>
       <p>Solution: {item.answer} {item.unit}.</p>
     </div>)}
     <button type="button" disabled={busy} onClick={()=>setResult(null)} className="text-sm font-medium text-cyan-800 underline">Done</button>
   </div>}
   {!pending&&!refreshNeeded&&summary.status==="completed"&&
     (summary.modelScore===0||summary.modelScore===1)&&<ReinforcementPractice key={`${owner}:modeling:${variant}`} skill="modeling" variant={variant} disabled={busy}/>}
   {!pending&&!refreshNeeded&&summary.status==="completed"&&
     (summary.answerScore===0||summary.answerScore===1)&&<ReinforcementPractice key={`${owner}:calculation:${variant}`} skill="calculation" variant={variant} disabled={busy}/>}
   {refreshNeeded&&<p role="status" className="mt-2 text-sm text-slate-600">Result saved. Refresh this page to update your applied-practice status.</p>}
   {busy&&<p role="status" className="mt-2 text-xs text-slate-600">Checking…</p>}
   {message&&<p role="alert" className="mt-2 text-sm text-slate-700">{message}</p>}
   <p className="mt-3 text-xs text-slate-500">This is separate applied-practice evidence. It does not change equation challenge eligibility. A new successful equation check unlocks another applied check.</p>
 </section>;
}

"use client";
import {useEffect,useRef,useState} from "react";
import PracticePath from "./PracticePath";
import ReinforcementPractice from "./ReinforcementPractice";
import type {PracticeRecommendation} from "@/lib/practicePath";
import {supabase} from "@/lib/supabaseClient";
import type {FamilyProgress,MasteryProgress} from "@/lib/masteryEvidence";
import type {EquationFamily} from "@/lib/independentCheck";

type Pending={status:"pending";reviewId:string;attempt:string;questions:string[];kind:"retention"|"recovery"};
type Result={status:"passed"|"practice_needed";score:number};
export default function DueReview({owner,families,recommendation,onProgress}:{owner:string;families:FamilyProgress[];recommendation:PracticeRecommendation|null;onProgress:(progress:MasteryProgress)=>void}){
  const [family,setFamily]=useState<EquationFamily|null>(null);
  const [pending,setPending]=useState<Pending|null>(null);
  const [result,setResult]=useState<Result|null>(null);
  const [answers,setAnswers]=useState(["",""]);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [refreshNeeded,setRefreshNeeded]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  async function act(body:object){
    if(active.current)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setMessage("");
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const {data:{session}}=await supabase.auth.getSession();
      if(session?.user.id!==owner)throw new Error("Sign in again to review your progress.");
      const headers={Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"};
      const response=await fetch("/api/review-check",{method:"POST",headers,body:JSON.stringify(body),signal:controller.signal,cache:"no-store"});
      const data=await response.json();
      if(controller.signal.aborted)return;
      if(data.status==="expired"){setPending(null);setAnswers(["",""]);setMessage("This review expired. Start it again for fresh equations.");return;}
      if(!response.ok||data.safetyNotice)throw new Error(data.message||"Review unavailable. Please try again.");
      if(data.status==="pending"){setPending(data);setAnswers(["",""]);setResult(null);}
      else if(data.status==="passed"||data.status==="practice_needed"){
        setPending(null);setAnswers(["",""]);setResult(data);setRefreshNeeded(true);
        try{
          const refreshed=await fetch("/api/mastery-check",{headers,cache:"no-store",signal:controller.signal});
          if(refreshed.ok){const progress=await refreshed.json();if(!controller.signal.aborted&&Array.isArray(progress.families)){onProgress(progress);setRefreshNeeded(false);}}
        }catch{/* Saved result remains valid even if dashboard refresh fails. */}
      }else throw new Error("Review unavailable. Please try again.");
    }catch(e){if(active.current===controller)setMessage(controller.signal.aborted?"Request timed out. Please try again.":e instanceof Error?e.message:"Review unavailable.");}
    finally{clearTimeout(timer);if(active.current===controller){active.current=null;setBusy(false);}}
  }
  function start(next:EquationFamily){if(active.current||refreshNeeded)return;setFamily(next);setResult(null);setPending(null);setAnswers(["",""]);void act({action:"start",family:next});}
  const due=families.filter(item=>item.reviewDue);
  const otherDue=due.filter(item=>item.family!==recommendation?.family||recommendation?.action!=="review"||recommendation.version!=="linear-path-v1");
  if(!due.length&&!pending&&!result&&!message&&!recommendation)return null;
  return <>
  {recommendation&&!refreshNeeded&&!pending&&!result&&<PracticePath recommendation={recommendation} families={families} busy={busy} onReview={start}/>}
  {recommendation&&!refreshNeeded&&!pending&&!result&&recommendation.version==="linear-path-v1"&&
    ["foundation_retry","possible_foundation_gap","skill_retry"].includes(recommendation.reason)&&
    families.some(item=>item.family===recommendation.family)&&
    <ReinforcementPractice key={`${owner}:${recommendation.family}:${recommendation.variant}:${recommendation.reason}`}
      skill={recommendation.family} variant={recommendation.variant} disabled={busy}/>}
  {refreshNeeded&&<p role="status" className="mt-3 text-sm text-slate-600">Your review was saved. Refresh this page to update your practice recommendations.</p>}
  {((otherDue.length>0&&!refreshNeeded)||pending||result||message||busy)&&<div className="mt-4 rounded-2xl border border-cyan-200 bg-cyan-50/60 p-4">
    <h3 className="font-semibold text-slate-900">Practice review</h3>
    {!pending&&!result&&!refreshNeeded&&otherDue.length>0&&<><p className="mt-1 text-sm text-slate-600">Try two fresh equations to see what you remember.</p>
      <div className="mt-3 flex flex-wrap gap-2">{otherDue.map(item=><button key={item.family} disabled={busy} onClick={()=>start(item.family)} className="rounded-xl bg-cyan-800 px-3 py-2 text-sm text-white disabled:opacity-50">{item.reviewKind==="recovery"?"Review":"Refresh"}: {item.label}</button>)}</div></>}
    {pending&&<form className="mt-3 space-y-3" onSubmit={e=>{e.preventDefault();void act({action:"submit",reviewId:pending.reviewId,attempt:pending.attempt,answers});}}>
      {pending.questions.map((q,i)=><label key={q} className="block text-sm font-medium text-slate-900">{q}<input required maxLength={200} disabled={busy} value={answers[i]} onChange={e=>setAnswers(old=>old.map((a,j)=>j===i?e.target.value:a))} placeholder="Enter your equation answer" autoComplete="off" className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2"/></label>)}
      <button disabled={busy} className="rounded-xl bg-cyan-800 px-4 py-2 text-sm text-white disabled:opacity-50" type="submit">Check answers</button>
      <button disabled={busy} type="button" onClick={()=>{setPending(null);setAnswers(["",""]);}} className="ml-2 text-sm text-slate-700">Close review</button>
    </form>}
    {result&&<div className="mt-3" role="status"><p className="font-medium">{result.score} of 2 correct. {result.status==="passed"?"Review complete!":"More practice is recommended."}</p><button type="button" disabled={busy} onClick={()=>{setResult(null);setFamily(null);}} className="mt-2 text-sm text-cyan-800 underline">Done</button></div>}
    {message&&<p role="alert" className="mt-2 text-sm text-slate-700">{message}</p>}
    {busy&&<p role="status" className="mt-2 text-xs text-slate-600">Checking…</p>}
    {message&&!pending&&family&&!busy&&!refreshNeeded&&<button type="button" onClick={()=>start(family)} className="mt-2 text-sm text-cyan-800 underline">Try again</button>}
  </div>}
  </>;
}

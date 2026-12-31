"use client";
import Link from "next/link";
import type {FamilyProgress} from "@/lib/masteryEvidence";
import type {PracticeRecommendation,PracticeReason} from "@/lib/practicePath";
import {practiceStarter} from "@/lib/practiceStarters";
import type {EquationFamily} from "@/lib/independentCheck";

// Only public, arithmetic-generated exercises enter the URL. No owner, evidence, error codes,
// previous answers or student-provided content.
const reasons:Record<PracticeReason,string>={
  foundation_retry:"A recent check suggests this foundation needs more practice before combining operations.",
  possible_foundation_gap:"A recent two-step answer suggests revisiting this operation may help. It does not establish a specific weakness.",
  skill_retry:"A recent two-step check suggests more practice combining operations.",
  foundation_refresh:"Refresh this foundation before combining operations again.",
  skill_refresh:"Check whether you still remember how to combine the operations.",
  foundation_unchecked:"This foundation has not been checked recently. Try it before combining operations.",
  foundation_evidence:"Build more evidence on this foundation before combining operations.",
  build_skill:"Your recent foundation checks support trying two-step equations.",
  challenge:"Your recent two-step checks support a harder exercise.",
};
export default function PracticePath({recommendation,families,busy,onReview}:{recommendation:PracticeRecommendation;families:FamilyProgress[];busy:boolean;onReview:(family:EquationFamily)=>void}){
  const skill=families.find(p=>p.family===recommendation.family);
  if(recommendation.version!=="linear-path-v1"||!skill||!Object.hasOwn(reasons,recommendation.reason)||
     !["review","practice","challenge"].includes(recommendation.action)||
     (recommendation.action==="review"&&!skill.reviewDue))return null;
  const isReview=recommendation.action==="review";
  const prompt=practiceStarter(skill.family,recommendation.action==="challenge",recommendation.variant);
  if(!isReview&&!prompt)return null;
  return <section className="mt-4 rounded-2xl border border-cyan-200 bg-cyan-50/60 p-4" aria-label="Recommended next practice">
    <h3 className="font-semibold text-slate-900">Recommended next step</h3>
    <p className="mt-2 font-medium text-cyan-900">{skill.label}</p>
    <p className="mt-1 text-sm text-slate-700">{reasons[recommendation.reason]}</p>
    <div className="mt-3">
      {isReview?<button type="button" disabled={busy} onClick={()=>onReview(skill.family)} className="rounded-xl bg-cyan-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Start review</button>:
        busy?<span className="text-sm text-slate-600">Finish the current review to continue.</span>:
        <Link href={`/demo?reviewPrompt=${encodeURIComponent(prompt??"")}`} className="inline-block rounded-xl bg-cyan-800 px-4 py-2 text-sm font-medium text-white">{recommendation.action==="challenge"?"Try a harder equation":"Practice this skill"}</Link>}
    </div>
    <p className="mt-3 text-xs text-slate-600">Optional guidance based on recent checks. You can practice any skill; this does not change challenge eligibility.</p>
  </section>;
}

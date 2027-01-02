"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import AppliedCheck from "@/components/AppliedCheck";
import DueReview from "@/components/DueReview";
import AccountMenu from "@/components/AccountMenu";
import BrandLogo from "@/components/BrandLogo";
import HelpFeedbackButton from "@/components/HelpFeedbackButton";
import { accountWorkspaceUser } from "@/lib/accountWorkspace";
import { supabase } from "@/lib/supabaseClient";
import {
  createDefaultLearningProfile,
} from "@/lib/learningProfile";
import type { MasteryProgress } from "@/lib/masteryEvidence";
import type { LearningProfile } from "@/lib/learningProfile";

type ActiveLearningSession = {
  id: string;
  topic: string | null;
  subtopic: string | null;
  status: string;
  current_problem: string | null;
  pinned_problem: string | null;
  summary: string | null;
  started_at: string;
  last_message_at: string | null;
  updated_at: string;
};

type ReviewItem = {
  id: string;
  label: string;
  title: string;
  description: string;
  prompt: string;
};

export default function DashboardPage() {
  const [learningProfile, setLearningProfile] = useState<LearningProfile>(
    createDefaultLearningProfile
  );
  const [activeSession, setActiveSession] =
    useState<ActiveLearningSession | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [sessionLoadError,setSessionLoadError]=useState(false);
  const [reload,setReload]=useState(0);

  const [masteryProgress,setMasteryProgress]=useState<MasteryProgress|null>(null);
  const [masteryLoaded,setMasteryLoaded]=useState(false);
  const [reviewOwner,setReviewOwner]=useState<string|null>(null);
  const activeOwner=useRef<string|null>(null);

  useEffect(() => {
    let active=true, generation=0, received=false;
    let readTimeout: ReturnType<typeof setTimeout>|undefined;
    const authTimeout=setTimeout(()=>{if(active&&!received){setSessionLoadError(true);setSessionLoaded(true);}},10000);
    let timer: ReturnType<typeof setTimeout>|undefined;
    let controller: AbortController|undefined;
    // Defer network work outside the auth callback; discard stale account results.
    const load=(session: {user:{id:string;is_anonymous?:boolean};access_token:string}|null)=>{
      const current=++generation;
      const owner=accountWorkspaceUser(session);
      activeOwner.current=owner;setReviewOwner(owner);
      controller?.abort();controller=new AbortController();
      if(timer)clearTimeout(timer);if(readTimeout)clearTimeout(readTimeout);
      setLearningProfile(createDefaultLearningProfile());
      setActiveSession(null);setSessionLoaded(false);setSessionLoadError(false);
      setMasteryProgress(null);setMasteryLoaded(false);
      if(!session||!owner){setSessionLoaded(true);setMasteryLoaded(true);return;}
      const userId=owner, controllerForRequest=controller, signal=controller.signal;
      readTimeout=setTimeout(()=>{if(active&&current===generation){generation++;controllerForRequest.abort();setSessionLoadError(true);setSessionLoaded(true);setMasteryLoaded(true);}},10000);
      timer=setTimeout(async()=>{
        try {
          // Progress latency must not block the ordinary dashboard.
          const timeout=setTimeout(()=>controllerForRequest.abort(),8000);
          void fetch("/api/mastery-check",{headers:{Authorization:`Bearer ${session.access_token}`},cache:"no-store",signal})
            .then(async response=>response.ok?await response.json():null)
            .then(progressResponse=>{if(active&&current===generation&&progressResponse&&Array.isArray(progressResponse.families))setMasteryProgress(progressResponse);})
            .catch(()=>null)
            .finally(()=>{clearTimeout(timeout);if(active&&current===generation)setMasteryLoaded(true);});
          const [profileResult,sessionResult]=await Promise.all([
            supabase.from("learning_profiles").select("profile").eq("user_id",userId).abortSignal(signal).maybeSingle(),
            supabase.from("learning_sessions").select("id, topic, subtopic, status, current_problem, pinned_problem, summary, started_at, last_message_at, updated_at")
              .eq("user_id",userId).eq("status","active").order("last_message_at",{ascending:false,nullsFirst:false})
              .order("updated_at",{ascending:false}).limit(1).abortSignal(signal).maybeSingle(),
          ]);
          if(!active||current!==generation)return;
          if(profileResult.error||sessionResult.error)throw new Error("Dashboard data unavailable");
          if(profileResult.data?.profile)setLearningProfile({...createDefaultLearningProfile(),...(profileResult.data.profile as Partial<LearningProfile>)});
          setActiveSession((sessionResult.data as ActiveLearningSession|null)??null);
        }catch{if(active&&current===generation)setSessionLoadError(true);}
        finally{if(active&&current===generation){clearTimeout(readTimeout);setSessionLoaded(true);}}
      },0);
    };
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(!active)return;
      if(event==="INITIAL_SESSION"||event==="SIGNED_IN"||event==="SIGNED_OUT"||event==="USER_UPDATED"){received=true;clearTimeout(authTimeout);load(session);}
    });
    void supabase.auth.getSession().then(({data,error})=>{
      if(!active||received)return;
      received=true;clearTimeout(authTimeout);
      if(error){setSessionLoadError(true);setSessionLoaded(true);}else load(data.session);
    }).catch(()=>{if(active&&!received){received=true;clearTimeout(authTimeout);setSessionLoadError(true);setSessionLoaded(true);}});
    return ()=>{active=false;activeOwner.current=null;generation++;subscription.unsubscribe();controller?.abort();clearTimeout(authTimeout);if(readTimeout)clearTimeout(readTimeout);if(timer)clearTimeout(timer);};
  }, [reload]);

  if(!sessionLoaded||sessionLoadError||!reviewOwner) return (
    <main className="min-h-screen bg-[#f8fafc] px-5 py-12 text-slate-950">
      <section className="mx-auto max-w-lg rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <Link href="/" aria-label="StepWise home"><BrandLogo className="text-xl" /></Link>
        <h1 className="mt-6 text-2xl font-bold">Your learning dashboard</h1>
        <p role="status" className="mt-3 leading-7 text-slate-600">{!sessionLoaded?"Checking your account and saved work…":sessionLoadError?"We couldn’t load your saved work. This doesn’t mean your progress is gone.":"Sign in to see your saved learning. You can try prepared practice without an account."}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          {sessionLoadError&&<button type="button" onClick={()=>{setSessionLoaded(false);setSessionLoadError(false);setReload(n=>n+1);}} className="rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white">Retry loading</button>}
          <Link href="/try" prefetch={false} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold">Try sample practice</Link>
          {sessionLoaded&&!reviewOwner&&!sessionLoadError&&<Link href="/login" className="rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white">Sign in</Link>}
        </div>
      </section>
    </main>
  );

  const recentProblem = learningProfile.problemHistory[0];
  const usageCount =
    learningProfile.problemHistory.length +
    learningProfile.completedProblems +
    learningProfile.tutoringStateHistory.length;
  const personalizationPhase =
    usageCount >= 5 || learningProfile.completedProblems >= 2
      ? "established"
      : usageCount >= 1
        ? "early"
        : "new";
  const activeProblemText =
    activeSession?.pinned_problem || activeSession?.current_problem || "";
  const primaryTopic =
    activeSession?.subtopic ||
    activeSession?.topic ||
    recentProblem?.subtopic ||
    learningProfile.recentConcepts[0] ||
    learningProfile.currentSubject;
  const hasActiveSession = Boolean(activeSession);
  const hasDueReview = Boolean(reviewOwner && masteryProgress?.families.some(item => item.reviewDue));
  const hasLearningMemory = personalizationPhase !== "new";
  const headline = !sessionLoaded
    ? "Welcome back."
    : hasActiveSession
    ? `Ready to continue ${primaryTopic.toLowerCase()}?`
    : hasLearningMemory
    ? `Ready to continue ${primaryTopic.toLowerCase()}?`
    : "What would you like to practice today?";
  const primaryCtaLabel = !sessionLoaded
    ? "Loading..."
    : hasActiveSession
    ? "Continue Learning"
    : "Start Learning";
  const primaryCtaHref = activeSession
    ? `/tutor/session/${activeSession.id}`
    : "/demo";
  const supportingCopy = hasActiveSession
    ? "Pick up the tutoring thread where you left off."
    : hasLearningMemory
    ? "Start a fresh problem or review a recent topic."
    : "Upload a worksheet, paste a problem, or choose a practice topic.";
  const recommendedNext = buildRecommendation(
    learningProfile,
    personalizationPhase
  );
  const reviewPlan = buildReviewPlan(learningProfile, personalizationPhase);
  const visibleTopics = Array.from(new Set(learningProfile.recentConcepts.filter(Boolean))).slice(0,2);
  const recentLearningItems = learningProfile.problemHistory.slice(0, 2);
  const lastActiveLabel = activeSession
    ? formatRelativeTime(activeSession.last_message_at || activeSession.updated_at)
    : recentProblem
    ? formatRelativeTime(recentProblem.lastPracticedAt)
    : "Ready when you are";

  return (
    <main className="min-h-screen bg-[#f8fafc] text-slate-950">
      <nav className="bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3 sm:px-8">
          <Link href="/" aria-label="StepWise home">
            <BrandLogo className="text-xl" />
          </Link>

          <AccountMenu />
        </div>
      </nav>

      <section className="mx-auto max-w-6xl px-5 py-7 sm:px-8 lg:py-10">
        <div className="grid gap-5 lg:grid-cols-[1.35fr_0.65fr]">
          <section className="rounded-[2rem] bg-white p-6 shadow-sm shadow-slate-200/70 sm:p-8">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h1 className="max-w-3xl text-4xl font-bold leading-tight tracking-normal text-slate-950 sm:text-5xl">
                  {headline}
                </h1>
                <p className="mt-4 max-w-2xl text-base leading-7 text-slate-600">
                  {supportingCopy}
                </p>
              </div>

              <div className="flex shrink-0 flex-col gap-2 sm:flex-row lg:flex-col">
                <Link
                  href={primaryCtaHref}
                  className="rounded-full bg-cyan-500 px-6 py-3 text-center text-sm font-semibold text-white shadow-sm shadow-cyan-100 transition hover:-translate-y-0.5 hover:bg-cyan-600"
                >
                  {primaryCtaLabel}
                </Link>
                {hasDueReview && (
                  <Link href="#verified-practice" className="rounded-full border border-cyan-200 px-6 py-3 text-center text-sm font-semibold text-cyan-800 hover:bg-cyan-50">
                    Review a skill that’s due
                  </Link>
                )}
                {hasActiveSession && (
                  <Link
                    href="/demo"
                    className="rounded-full bg-slate-50 px-6 py-3 text-center text-sm font-semibold text-slate-600 transition hover:-translate-y-0.5 hover:bg-slate-100"
                  >
                    New Problem
                  </Link>
                )}
              </div>
            </div>

            <div className="mt-7 rounded-[1.5rem] bg-slate-50/80 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase text-slate-400">
                    {hasActiveSession ? "Resume session" : "Ready to begin"}
                  </p>
                  <p className="mt-1 text-base font-semibold text-slate-900">
                    {hasActiveSession
                      ? [activeSession?.topic, activeSession?.subtopic]
                          .filter(Boolean)
                          .join(" • ") || "Active tutoring session"
                      : recentProblem
                      ? `${recentProblem.topic} • ${recentProblem.subtopic}`
                      : "Your tutor is ready whenever you are"}
                  </p>
                </div>
                <span className="w-fit rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 shadow-sm">
                  {lastActiveLabel}
                </span>
              </div>

              <p className="mt-3 line-clamp-2 text-sm leading-6 text-slate-500">
                {activeProblemText ||
                  recentProblem?.extractedText ||
                  "Your first session will start building learning history."}
              </p>
            </div>
          </section>

          <Link
            href="/demo"
            className="group flex flex-col rounded-[2rem] bg-white/75 p-5 shadow-sm shadow-slate-200/60 transition hover:-translate-y-1 hover:bg-white hover:shadow-lg hover:shadow-slate-200/80 sm:p-6"
          >
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-950">
              Upload homework.
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-500">
              Drop in a worksheet or screenshot and start with the exact problem
              in front of you.
            </p>
            <div className="mt-5 flex flex-1 items-end">
              <div className="w-full rounded-[1.35rem] border border-dashed border-cyan-200 bg-cyan-50/50 p-4 transition group-hover:border-cyan-300 group-hover:bg-cyan-50">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-lg shadow-sm">
                    +
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-cyan-900">
                      Add a worksheet
                    </p>
                    <p className="mt-0.5 text-xs text-cyan-700">
                      PNG, JPEG, WebP or GIF image
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </Link>
        </div>

        <section className="mt-5 rounded-[2rem] bg-white p-5 shadow-sm shadow-slate-200/60 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-cyan-700">
                Review today
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
                Keep yesterday&apos;s learning warm.
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
                A short review is enough. Pick one card and StepWise will turn it
                into a guided refresh.
              </p>
            </div>

            <Link
              href="/demo"
              className="w-fit rounded-full bg-slate-950 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-slate-200 transition hover:-translate-y-0.5 hover:bg-slate-800"
            >
              Open Tutor
            </Link>
          </div>

          <div className="mt-5 grid gap-3 md:grid-cols-3">
            {reviewPlan.map((item) => (
              <Link
                key={item.id}
                href={`/demo?reviewPrompt=${encodeURIComponent(item.prompt)}`}
                className="group flex min-h-44 flex-col rounded-[1.35rem] bg-slate-50 p-4 transition hover:-translate-y-0.5 hover:bg-cyan-50/70 hover:shadow-md hover:shadow-slate-200/70"
              >
                <span className="w-fit rounded-full bg-white px-3 py-1 text-[11px] font-semibold uppercase text-slate-500 shadow-sm group-hover:text-cyan-800">
                  {item.label}
                </span>
                <h3 className="mt-3 text-base font-bold leading-6 text-slate-950">
                  {item.title}
                </h3>
                <p className="mt-2 flex-1 text-sm leading-6 text-slate-500">
                  {item.description}
                </p>
                <span className="mt-4 text-xs font-semibold text-cyan-700">
                  Start guided review
                </span>
              </Link>
            ))}
          </div>
        </section>

        <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_0.72fr]">
          <Link
            href="/demo"
            className="group rounded-[2rem] bg-white/85 p-5 shadow-sm shadow-slate-200/60 transition hover:-translate-y-0.5 hover:bg-white hover:shadow-md hover:shadow-slate-200/70 sm:p-6"
          >
            <h2 className="text-2xl font-bold tracking-tight text-slate-950">
              {recommendedNext.title}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
              {recommendedNext.description}
            </p>
          </Link>

          <section className="rounded-[2rem] bg-white/60 p-5 sm:p-6">
            <h2 className="text-base font-bold text-slate-950">
              Recent practice topics
            </h2>
            {personalizationPhase !== "new" && (
              <div className="mt-4 flex flex-wrap gap-2">
                {visibleTopics.map((strength) => (
                  <span
                    key={strength}
                    className="rounded-full bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-800"
                  >
                    {strength}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-4 text-sm leading-6 text-slate-500">
              Topics reflect guided practice, not verified mastery.
            </p>
          </section>
        </div>

        <section id="verified-practice" className="mt-5 scroll-mt-4 rounded-[2rem] bg-white p-5 shadow-sm shadow-slate-200/60 sm:p-6" aria-label="Verified practice progress">
          <h2 className="text-xl font-bold text-slate-950">Verified practice progress</h2>
          <p className="mt-2 text-sm text-slate-600">Checks on fresh equations count separately from guided tutoring. Three successful checks from separate tutoring sessions at least 24 hours apart unlock a harder check within that skill.</p>
          {!masteryLoaded ? <p role="status" className="mt-3 text-sm text-slate-500">Loading verified progress…</p> : !masteryProgress ? <p className="mt-3 text-sm text-slate-500">Verified progress is not available right now.</p> : <>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {masteryProgress.families.map(item=><article key={item.family} className="rounded-2xl border border-slate-200 p-4">
                <h3 className="font-semibold text-slate-900">{item.label}</h3>
                <p className="mt-2 text-sm font-medium text-cyan-800">{{
                  not_yet_checked:"Not checked yet",building:"Building evidence",review_needed:"Review recommended",consistent:"Consistent recent checks",review_due:"Refresh due"
                }[item.status]}</p>
                <p className="mt-1 text-sm text-slate-600">{Math.min(item.spacedPasses,3)} of 3 spaced passes{item.nextDifficulty==="challenge"?" · Challenge available":""}</p>
                {item.reviewKind&&<p className="mt-2 text-xs text-slate-600">{item.reviewDue?"Review available":`Next review in ${item.daysUntilReview} day(s)`}</p>}
                {item.gapEvidence==="repeated_difficulty"&&<p className="mt-2 text-sm text-slate-700">Recent checks at least 24 hours apart suggest revisiting this skill.</p>}
                {item.gapEvidence==="recovery_observed"&&<p className="mt-2 text-sm text-cyan-800">A later check showed recovery. Keep practicing to retain it.</p>}
                {item.reviewFocus&&<p className="mt-1 text-xs text-slate-600">Practice focus: {item.reviewFocus}</p>}
                {item.lastReview&&<p className="mt-1 text-xs text-slate-500">Last review: {item.lastReview==="practice_needed"?"More practice recommended":"Both answers correct"}</p>}
              </article>)}
            </div>
            {reviewOwner&&<DueReview key={reviewOwner} owner={reviewOwner} families={masteryProgress.families} recommendation={masteryProgress.recommendation??null} onProgress={progress=>{if(activeOwner.current===reviewOwner)setMasteryProgress(progress);}}/>}
            {reviewOwner&&masteryProgress.transfer&&<AppliedCheck key={`applied-${reviewOwner}`} owner={reviewOwner} summary={masteryProgress.transfer} variant={masteryProgress.recommendation?.variant??0} onProgress={progress=>{if(activeOwner.current===reviewOwner)setMasteryProgress(progress);}}/>}
            {masteryProgress.legacyChecks>0&&<p className="mt-3 text-xs text-slate-500">{masteryProgress.legacyChecks} earlier check(s) are preserved but do not establish a skill-specific result.</p>}
            <p className="mt-3 text-xs text-slate-500">Evidence uses the last 30 days. Reviews refresh evidence without replacing the three separate tutoring checks. Correct answers do not prove that you worked without help.</p>
          </>}
        </section>

        <div
          className={`mt-5 grid gap-5 ${
            hasLearningMemory ? "lg:grid-cols-[0.72fr_1fr]" : ""
          }`}
        >
          {hasLearningMemory && (
            <section className="rounded-[2rem] bg-white/55 p-5 sm:p-6">
              <h2 className="text-base font-bold text-slate-950">
                Learning rhythm
              </h2>
              <div className="mt-4 grid gap-3">
                <LearningMetric
                  label="Pacing"
                  value={learningProfile.pacingPreference}
                />
                <LearningMetric
                  label="Independence"
                  value={learningProfile.independenceLevel.replace("_", " ")}
                />
              </div>
            </section>
          )}

          <section className="rounded-[2rem] bg-white/55 p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-950">
                  {recentProblem
                    ? "Recent work"
                    : "Start whenever you’re ready"}
                </h2>
              </div>
              <Link
                href="/assignments"
                className="rounded-full bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
              >
                Saved work
              </Link>
            </div>

            <div className="mt-4 space-y-3">
              {recentLearningItems.length ? (
                recentLearningItems.map((problem) => (
                  <div
                    key={problem.id}
                    className="rounded-[1.35rem] bg-slate-50 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-900">
                        {problem.problemType}
                      </p>
                      <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-500">
                        {problem.completionStatus.replace("_", " ")}
                      </span>
                    </div>
                    <p className="mt-1 text-sm leading-6 text-slate-500">
                      {problem.topic} to {problem.subtopic}
                    </p>
                  </div>
                ))
              ) : (
                <div className="rounded-[1.35rem] bg-slate-50 p-4">
                  <p className="text-sm font-semibold text-slate-900">
                    Start with a worksheet whenever you’re ready.
                  </p>
                  <p className="mt-1 text-sm leading-6 text-slate-500">
                    Your next tutoring session will appear here.
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      </section>
      <HelpFeedbackButton
        showLauncher={false}
        context={{
          page: "dashboard",
          phase: personalizationPhase,
          recentProblem: recentProblem?.extractedText,
          currentSubject: learningProfile.currentSubject,
        }}
      />
    </main>
  );
}

function LearningMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[1.25rem] bg-white/70 px-4 py-3 shadow-sm shadow-slate-200/50">
      <p className="text-xs font-semibold uppercase text-slate-400">{label}</p>
      <p className="mt-1 text-sm font-semibold capitalize text-slate-900">
        {value}
      </p>
    </div>
  );
}

function buildReviewPlan(
  profile: LearningProfile,
  phase: "new" | "early" | "established"
): ReviewItem[] {
  const recentProblem = profile.problemHistory[0];
  const reviewSkill =
    profile.spacedReviewQueue[0] ||
    profile.conceptsNeedingReinforcement[0] ||
    profile.formulaConfusions[0] ||
    profile.setupMistakes[0] ||
    recentProblem?.subtopic ||
    profile.recentConcepts[0];
  const mistakeToCheck =
    profile.recurringMistakes[0] ||
    recentProblem?.mistakesMade[0] ||
    profile.setupMistakes[0] ||
    profile.conceptualMisunderstandings[0];
  const keyIdea =
    recentProblem?.problemType ||
    profile.recentConcepts[0];
  const subject =
    recentProblem?.topic ||
    profile.subjectsStudied[0] ||
    (profile.currentSubject === "Waiting for a problem"
      ? "math"
      : profile.currentSubject);

  if (phase === "new") {
    return [
      {
        id: "first-problem",
        label: "Start",
        title: "Bring one real homework problem",
        description:
          "Paste a question or upload a screenshot so your review plan can become personal.",
        prompt:
          "I want to start a review habit. Help me work through one homework problem step by step.",
      },
      {
        id: "setup",
        label: "Skill",
        title: "Practice problem setup",
        description:
          "Start with the habit that helps most homework feel less overwhelming.",
        prompt:
          "Give me a short guided practice problem focused on setting up the first step.",
      },
      {
        id: "confidence",
        label: "Check-in",
        title: "Find what feels confusing",
        description:
          "Use one quick question to figure out where support would help most.",
        prompt:
          "Ask me one question to figure out what kind of math practice I should do today.",
      },
    ];
  }

  return [
    {
      id: "key-idea",
      label: "Key idea",
      title: keyIdea ? `Refresh ${keyIdea.toLowerCase()}` : `Review ${subject}`,
      description:
        "Revisit the main idea from recent tutoring before starting anything new.",
      prompt: `Give me a short guided review for ${keyIdea || subject}. Start with one quick setup question, not a full explanation.`,
    },
    {
      id: "mistake-check",
      label: "Watch for",
      title: mistakeToCheck
        ? `Check ${mistakeToCheck.toLowerCase()}`
        : "Check the step that usually slips",
      description:
        "Slow down around one likely mistake so it is easier to catch next time.",
      prompt: `Give me one short practice check for ${
        mistakeToCheck || "common setup or sign mistakes"
      }. Ask me to identify the issue before showing the fix.`,
    },
    {
      id: "one-more",
      label: "Practice",
      title: reviewSkill
        ? `Try one more ${reviewSkill.toLowerCase()} problem`
        : "Try one focused review problem",
      description:
        "Use a nearby problem to turn today’s review into something that sticks.",
      prompt: `Generate one ${
        phase === "established" ? "adaptive" : "guided"
      } practice problem for ${
        reviewSkill || subject
      }. Keep it short and ask one first-step question.`,
    },
  ];
}

function buildRecommendation(
  profile: LearningProfile,
  phase: "new" | "early" | "established"
) {
  const reviewSkill =
    profile.spacedReviewQueue[0] ||
    profile.conceptsNeedingReinforcement[0] ||
    profile.formulaConfusions[0];
  const recentProblem = profile.problemHistory[0];

  if (phase === "new") {
    return {
      title: "Start with a real homework problem",
      description: "Upload a worksheet or paste a question to begin.",
    };
  }

  if (phase === "established" && reviewSkill) {
    return {
      title: `Review ${reviewSkill.toLowerCase()} in one guided problem`,
      description: "A focused warm-up based on recent work.",
    };
  }

  if (recentProblem) {
    return {
      title: `Continue ${recentProblem.subtopic.toLowerCase()}`,
      description:
        phase === "early"
          ? "Keep going from your recent session."
          : "Pick up with a guided next step.",
    };
  }

  return {
    title: "Start with a real homework problem",
    description: "Upload a worksheet or paste a question to begin.",
  };
}

function formatRelativeTime(dateString: string) {
  const date = new Date(dateString);
  const diffMs = Date.now() - date.getTime();

  if (Number.isNaN(diffMs)) return "Recently active";

  const diffMinutes = Math.max(1, Math.round(diffMs / 60000));

  if (diffMinutes < 60) return `${diffMinutes} min ago`;

  const diffHours = Math.round(diffMinutes / 60);

  if (diffHours < 24) return `${diffHours} hr ago`;

  const diffDays = Math.round(diffHours / 24);

  return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
}

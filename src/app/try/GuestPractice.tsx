"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import BrandLogo from "@/components/BrandLogo";
import { advanceGuestJourney, guestLessons, guestChecks, guestFollowups, guestFollowupKind, initialGuestJourney, type GuestJourneyAction } from "@/lib/guestLessons";

export default function GuestPractice() {
  const [journey, setJourney] = useState(initialGuestJourney);
  const lessonIndex = journey.selected;
  const { progress, answer, followupStarted, followupAnswer } = journey.topics[lessonIndex];
  const lesson = guestLessons[lessonIndex];
  const check = guestChecks[lesson.id];
  const kind = guestFollowupKind(lesson.id, answer);
  const followup = kind ? guestFollowups[lesson.id][kind] : null;
  const step = lesson.steps[progress.step];
  const complete = !step;
  const nextButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const feedbackHeading = useRef<HTMLHeadingElement>(null);
  const followupHeading = useRef<HTMLHeadingElement>(null);
  const followupFeedback = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<"step" | "feedback" | "followup" | "followupFeedback" | null>(null);

  useEffect(() => {
    if (focusTarget.current === "feedback") feedbackHeading.current?.focus();
    else if (focusTarget.current === "followup") followupHeading.current?.focus();
    else if (focusTarget.current === "followupFeedback") followupFeedback.current?.focus();
    else if (focusTarget.current === "step") stepHeading.current?.focus();
    else if (progress.feedback === "correct") nextButton.current?.focus();
    focusTarget.current = null;
  }, [journey, progress.feedback]);

  function act(action: GuestJourneyAction) {
    if (action.type === "next" || action.type === "reset" || action.type === "topic") focusTarget.current = "step";
    if (action.type === "check") focusTarget.current = "feedback";
    if (action.type === "startFollowup") focusTarget.current = "followup";
    if (action.type === "followup") focusTarget.current = "followupFeedback";
    setJourney(current => advanceGuestJourney(current, action));
  }

  function selectLesson(index: number) {
    if (index !== lessonIndex) act({ type: "topic", index });
  }

  return (
    <main className="min-h-screen bg-[#f7fafc] text-slate-950">
      <nav className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <Link href="/" prefetch={false} aria-label="StepWise home"><BrandLogo className="text-xl" /></Link>
          <Link href="/login" prefetch={false} className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Sign in</Link>
        </div>
      </nav>
      <div className="mx-auto max-w-5xl px-5 py-9 sm:px-8 sm:py-14">
        <header className="mb-8 max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Try step-by-step practice</h1>
          <p className="mt-3 leading-7 text-slate-600">Choose a sample problem, work through hints and check your reasoning. No account needed.</p>
          <p className="mt-2 text-sm leading-6 text-slate-600">Pick an answer, get feedback about your choice, and ask for more help if needed. Completing a guided example is practice, not proof of mastery.</p>
          <p className="mt-2 text-sm leading-6 text-slate-600">This demo uses prepared explanations, not live AI. You can switch topics and return to your work. Choices stay on this page and reset when you leave or reload.</p>
        </header>
        <div className="grid gap-5 md:grid-cols-[240px_minmax(0,1fr)]">
          <aside aria-label="Choose a practice topic" className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Practice topics</h2>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
              {guestLessons.map((item, index) => (
                <button key={item.id} type="button" aria-pressed={lessonIndex === index} onClick={() => selectLesson(index)}
                  className={`rounded-2xl px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-cyan-700 ${lessonIndex === index ? "bg-cyan-50 text-cyan-900 ring-1 ring-cyan-300" : "bg-slate-50 text-slate-700 hover:bg-slate-100"}`}>
                  <span className="block font-semibold">{item.title}</span>
                  <span className="mt-1 block text-xs">{journey.topics[index].followupAnswer !== null ? "Practice complete" : journey.topics[index].answer !== null ? "Fresh problem tried" : journey.topics[index].progress.step === item.steps.length ? "Example complete" : journey.topics[index].progress.step > 0 ? `Step ${journey.topics[index].progress.step + 1} of ${item.steps.length}` : item.level}</span>
                </button>
              ))}
            </div>
          </aside>
          <section aria-label="Guided and fresh practice" className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{lesson.title}</h2>
              <button type="button" onClick={() => act({ type: "reset" })} className="rounded-full px-3 py-2 text-sm font-semibold text-cyan-800 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700">Restart this topic</button>
            </div>
            <p role="status" className="mt-3 text-sm font-medium text-slate-600">{complete ? "All steps complete" : `Step ${progress.step + 1} of ${lesson.steps.length}`}</p>
            <progress aria-label="Completed steps" className="mt-2 h-2 w-full accent-cyan-700" max={lesson.steps.length} value={progress.step} />
            <div className="mt-6 rounded-2xl bg-slate-50 p-5 text-center">
              <p className="text-xl font-semibold sm:text-2xl">{lesson.problem}</p>
            </div>
            {step ? (
              <div key={`${lesson.id}-${progress.step}`} className="mt-6">
                <h3 ref={stepHeading} tabIndex={-1} className="font-semibold focus-visible:outline-2 focus-visible:outline-cyan-700">{step.prompt}</h3>
                <div className="mt-4 grid gap-2">
                  {step.choices.map((choice, index) => (
                    <button key={choice} type="button" disabled={progress.feedback === "correct"}
                      onClick={() => act({ type: "choose", choice: index })}
                      className="min-h-12 rounded-2xl border border-slate-200 px-4 py-3 text-left text-sm font-medium text-slate-800 hover:border-cyan-500 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-70">
                      {choice}{progress.lastChoice === index && progress.feedback === "retry" && <span className="ml-2 text-xs text-amber-800">(Try again)</span>}
                    </button>
                  ))}
                </div>
                <div aria-live="polite" aria-atomic="true" className="mt-4 space-y-2">
                  {progress.feedback === "retry" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Not quite. {progress.lastChoice !== null ? step.choiceFeedback[progress.lastChoice] : "Try another choice."}</p>}
                  {progress.hintVisible && progress.feedback !== "correct" && <p className="rounded-xl bg-cyan-50 p-3 text-sm text-cyan-900">{progress.hintDepth === 1 ? step.cue : step.hint}</p>}
                  {progress.feedback === "correct" && <p className="rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{step.explanation}</p>}
                </div>
                <div className="mt-5 flex flex-wrap gap-3">
                  {progress.feedback === "correct" ? (
                    <button ref={nextButton} type="button" onClick={() => act({ type: "next" })} className="rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700">{progress.step + 1 === lesson.steps.length ? "Finish problem" : "Next step"}</button>
                  ) : (
                    <button type="button" onClick={() => act({ type: progress.hintVisible ? "hideHint" : "hint" })} aria-expanded={progress.hintVisible} className="rounded-full bg-slate-100 px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-50">{progress.hintVisible ? "Hide hint" : "Show hint"}</button>
                  )}
                  {progress.hintVisible && progress.hintDepth === 1 && progress.feedback !== "correct" &&
                    <button type="button" onClick={() => act({ type: "moreHelp" })} className="rounded-full bg-slate-100 px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700">More help</button>}
                </div>
              </div>
            ) : (
              <div className="mt-6">
                <h3 ref={stepHeading} tabIndex={-1} className="text-xl font-semibold text-emerald-800 focus-visible:outline-2 focus-visible:outline-cyan-700">Guided example complete</h3>
                <p className="mt-2 leading-7 text-slate-700">{lesson.summary}</p>
                <div className="mt-5 rounded-2xl border border-cyan-200 p-4">
                  <h4 className="font-semibold">Try a fresh problem on your own</h4>
                  <p className="mt-1 text-sm text-slate-600">Optional, without hints. One practice result is not proof of mastery.</p>
                  <p className="mt-3 font-medium">{check.prompt}</p>
                  {answer === null ? <div className="mt-3 grid gap-2">
                    {check.choices.map((choice,index)=><button key={choice} type="button" onClick={()=>act({type:"check",choice:index})}
                      className="min-h-12 rounded-xl border border-slate-300 px-4 py-3 text-left text-sm font-medium hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700">{choice}</button>)}
                  </div> : <div className="mt-3 rounded-xl bg-slate-50 p-3" aria-live="polite">
                    <h4 ref={feedbackHeading} tabIndex={-1} className="font-semibold focus-visible:outline-2 focus-visible:outline-cyan-700">{answer === check.correct ? "Correct on this fresh problem" : "Not quite — review the reasoning"}</h4>
                    <p className="mt-1 text-sm">You chose: {check.choices[answer]}</p>
                    <p className="mt-2 text-sm">{check.explanation}</p>
                  </div>}
                </div>
                {followup && <div className="mt-5 rounded-2xl border border-slate-200 p-4">
                  <h4 ref={followupHeading} tabIndex={-1} className="font-semibold focus-visible:outline-2 focus-visible:outline-cyan-700">{kind === "apply" ? "Apply the idea in a new situation" : "Practice the same idea with new numbers"}</h4>
                  <p className="mt-1 text-sm text-slate-600">{kind === "apply" ? "You answered the fresh problem correctly. Want to see how the same idea works in a different context?" : "Try a different example of the same skill, using the explanation above."} Optional, not a mastery assessment.</p>
                  {!followupStarted ? <button type="button" onClick={() => act({type:"startFollowup"})} className="mt-3 rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700">Try the next problem</button> : <>
                    <p className="mt-3 font-medium">{followup.prompt}</p>
                    {followupAnswer === null ? <div className="mt-3 grid gap-2">
                      {followup.choices.map((choice,index)=><button key={choice} type="button" onClick={()=>act({type:"followup",choice:index})}
                        className="min-h-12 rounded-xl border border-slate-300 px-4 py-3 text-left text-sm font-medium hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700">{choice}</button>)}
                    </div> : <div className="mt-3 rounded-xl bg-slate-50 p-3" aria-live="polite">
                      <h4 ref={followupFeedback} tabIndex={-1} className="font-semibold focus-visible:outline-2 focus-visible:outline-cyan-700">{followupAnswer === followup.correct ? "Correct on this problem" : "Not quite — here is the reasoning"}</h4>
                      <p className="mt-1 text-sm">You chose: {followup.choices[followupAnswer]}</p>
                      <p className="mt-2 text-sm">{followup.explanation}</p>
                      <p className="mt-2 text-sm text-slate-600">You can revisit the example or try another topic when ready.</p>
                    </div>}
                  </>}
                </div>}
                <button type="button" onClick={() => selectLesson((lessonIndex + 1) % guestLessons.length)} className="mt-5 rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700">Try another topic</button>
              </div>
            )}
          </section>
        </div>
        <p className="mt-7 text-sm leading-6 text-slate-600">Personalized homework help requires an eligible account. Live AI access is not available in this demo.</p>
      </div>
    </main>
  );
}

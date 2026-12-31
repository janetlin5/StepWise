"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import BrandLogo from "@/components/BrandLogo";
import { advanceGuestLesson, guestLessons, initialGuestProgress, type GuestAction } from "@/lib/guestLessons";

export default function GuestPractice() {
  const [lessonIndex, setLessonIndex] = useState(0);
  const [progress, setProgress] = useState(initialGuestProgress);
  const lesson = guestLessons[lessonIndex];
  const step = lesson.steps[progress.step];
  const complete = !step;
  const nextButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const focusStep = useRef(false);

  useEffect(() => {
    if (progress.feedback === "correct") nextButton.current?.focus();
    else if (focusStep.current) {
      stepHeading.current?.focus();
      focusStep.current = false;
    }
  }, [lessonIndex, progress]);

  function act(action: GuestAction) {
    if (action.type === "next" || action.type === "reset") focusStep.current = true;
    setProgress(current => advanceGuestLesson(lesson, current, action));
  }

  function selectLesson(index: number) {
    focusStep.current = true;
    setLessonIndex(index);
    setProgress(initialGuestProgress());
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
          <p className="mt-2 text-sm leading-6 text-slate-600">Pick an answer, use a hint if needed, then select Next step. Completing a guided example is practice, not proof of mastery.</p>
          <p className="mt-2 text-sm leading-6 text-slate-600">This demo uses prepared explanations, not live AI. Your practice choices stay on this page and reset when you leave or reload.</p>
        </header>
        <div className="grid gap-5 md:grid-cols-[240px_1fr]">
          <aside aria-label="Choose a practice topic" className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Practice topics</h2>
            <div className="grid gap-2">
              {guestLessons.map((item, index) => (
                <button key={item.id} type="button" aria-pressed={lessonIndex === index} onClick={() => selectLesson(index)}
                  className={`rounded-2xl px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-cyan-700 ${lessonIndex === index ? "bg-cyan-50 text-cyan-900 ring-1 ring-cyan-300" : "bg-slate-50 text-slate-700 hover:bg-slate-100"}`}>
                  <span className="block font-semibold">{item.title}</span>
                  <span className="mt-1 block text-xs">{item.level}</span>
                </button>
              ))}
            </div>
          </aside>
          <section aria-label="Guided practice" className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{lesson.title}</h2>
              <button type="button" onClick={() => act({ type: "reset" })} className="rounded-full px-3 py-2 text-sm font-semibold text-cyan-800 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700">Start over</button>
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
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-left text-sm font-medium text-slate-800 hover:border-cyan-500 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-70">
                      {choice}
                    </button>
                  ))}
                </div>
                <div aria-live="polite" aria-atomic="true" className="mt-4 space-y-2">
                  {progress.feedback === "retry" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Not quite. Try another choice, or ask for a hint.</p>}
                  {progress.hintVisible && progress.feedback !== "correct" && <p className="rounded-xl bg-cyan-50 p-3 text-sm text-cyan-900">{step.hint}</p>}
                  {progress.feedback === "correct" && <p className="rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{step.explanation}</p>}
                </div>
                <div className="mt-5 flex flex-wrap gap-3">
                  {progress.feedback === "correct" ? (
                    <button ref={nextButton} type="button" onClick={() => act({ type: "next" })} className="rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700">{progress.step + 1 === lesson.steps.length ? "Finish problem" : "Next step"}</button>
                  ) : (
                    <button type="button" onClick={() => act({ type: "hint" })} disabled={progress.hintVisible} className="rounded-full bg-slate-100 px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-50">Show hint</button>
                  )}
                </div>
              </div>
            ) : (
              <div role="status" className="mt-6">
                <h3 ref={stepHeading} tabIndex={-1} className="text-xl font-semibold text-emerald-800 focus-visible:outline-2 focus-visible:outline-cyan-700">Well done!</h3>
                <p className="mt-2 leading-7 text-slate-700">{lesson.summary}</p>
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

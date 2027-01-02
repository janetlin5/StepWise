import { StudentSafetyError, assertTutorOutput } from "@/lib/studentModeration";
import { containsDirectIdentifier, hasExplicitDistress, DISTRESS_NOTICE, PRIVACY_NOTICE, UPLOAD_LABEL, tutorRequestNotice } from "@/lib/studentSafety";
import { preflightRequest, admitVerifiedAccount } from "@/lib/requestAdmission";
import { paidAiAllowed } from "@/lib/deploymentIsolation";
import { AtomicUsageError, prepareAtomicUsage, type AtomicUsageScope } from "@/lib/atomicUsage";
import { authorizeSession } from "@/lib/sessionOwnership";
import { ApiInputError, readJsonObject, requireTextWithinLimit, validateLearningProfile, sanitizeTutoringSignals } from "@/lib/apiSecurity";
import { eligibleSource } from "@/lib/independentCheck";
import { createTargetedLinearPractice, evaluateEquationAnswer } from "@/lib/equationGrading";
import type { LinearErrorPattern } from "@/lib/coordinateGrading";
import { evaluateCoordinateAnswer, isCoordinateCheck } from "@/lib/coordinateGrading";
import { hasProposedNumericAnswer } from "@/lib/answerCheckIntent";
import { inferTutorTurnMode, isTutorExplanationRequest, isTutorConfusion } from "@/lib/tutorTurnIntent";
import { buildLinearParallelExample, selectSupportPlan, priorSupportStrategy, type SupportPlan, type SupportLevel } from "@/lib/tutorSupport";
import { createTutorStream } from "@/lib/tutorStreamServer";
import OpenAI from "openai";
import { NextResponse } from "next/server";
import type { LearningProfile } from "@/lib/learningProfile";
import {
  createSupabaseServerClient,
  getAuthenticatedUser,
  getTutorEligibility,
  getBearerToken,
} from "@/lib/usageLimits";
import {
  ensureLearningSession,
  recordLearningMemoryEvent,
  retrieveLearningMemory,
} from "@/lib/learningMemory";
import type { UsageEventType } from "@/lib/usageLimits";
import {
  classifyStepwiseTopic,
  getOffTopicRedirect,
} from "@/lib/topicGuardrails";
import {
  deriveHintEscalationLevel,
  deriveTutoringState,
  detectTopicCues,
  getHintEscalationInstructions,
  getPacingGuidance,
  getTutoringStateInstructions,
  summarizeLearningMemory,
} from "@/lib/tutoringState";
import type { TutoringSignals, TutoringState } from "@/lib/tutoringState";
import {
  isAllowedRequestOrigin,
  MAX_PRACTICE_FIELD_CHARS,
  MAX_PROBLEM_CHARS,
  MAX_SIGNAL_STRING_CHARS,
  MAX_WORKSHEET_SUMMARY_CHARS,
  MAX_WORKSHEET_TEXT_CHARS,
  sanitizeConversationHistory,
  truncateText,
} from "@/lib/apiSecurity";

type DemoHelpMode =
  | "hint"
  | "check_work"
  | "next_step"
  | "generate_practice"
  | "general";

type TutorIntentMode =
  | "tutoring"
  | "answer_check"
  | "screenshot_reference"
  | "practice"
  | "review"
  | "off_topic"
  | "clarification";

type RoutedTutorIntent = {
  mode: TutorIntentMode;
  effectiveMode: DemoHelpMode;
  reason: string;
};

type ConversationMessage = {
  role: "user" | "assistant";
  content: string;
};

type DemoHelpRequest = {
  problem?: string;
  currentProblem?: string;
  message?: string;
  mode?: DemoHelpMode;
  hintLevel?: HintLevel;
  conversationHistory?: ConversationMessage[];
  practiceTopic?: string;
  practiceDifficulty?: string;
  practiceType?: string;
  remediationAttempt?: string;
  learningProfile?: LearningProfile;
  tutoringSignals?: TutoringSignals;
  sessionId?: string;
  worksheetContext?: WorksheetContext | null;
};

type HintLevel = SupportLevel;

type AnswerEvaluationVerdict =
  | "correct"
  | "partially_correct"
  | "incorrect"
  | "ambiguous";

type AnswerEvaluation = {
  verdict: AnswerEvaluationVerdict;
  explanation: string;
  correctPieces: string[];
  incorrectPieces: string[];
  confidence: number;
  nextAction: string;
  completedProblem?: boolean;
  observedError?: LinearErrorPattern;
};

type WorksheetProblem = {
  id: string;
  label: string;
  extractedText: string;
  confidence?: number;
  subject?: string;
  skills?: string[];
  regionHint?: string;
  visualContext?: string;
  needsConfirmation?: boolean;
};

type WorksheetContext = {
  fileName?: string;
  fileType?: string;
  visualSummary?: string;
  currentProblem?: string;
  problems?: WorksheetProblem[];
  lastTargetPrompt?: string;
  updatedAt?: string;
};

const modeInstructions: Record<DemoHelpMode, string> = {
  hint:
    "Give one small hint only. Do not solve the whole problem. Make the next move feel doable, then ask the student to try it.",
  check_work:
    "Answer-checking mode. First evaluate the student's submitted answer or work. If correct, clearly confirm and briefly explain why. If partially correct, name what is right and isolate the first issue. If incorrect, describe the observed error if the submitted work supports it, otherwise ask for an intermediate step.",
  next_step:
    "Explain only the next step. Keep it short, avoid a full worked solution, and ask the student to try that step before continuing.",
  generate_practice:
    "Generate one targeted practice problem immediately. Do not validate the request, do not say it is correct, and do not show a checkpoint. Include the problem, a short skill note, and one first-step question.",
  general:
    "Respond like a tutor. Infer the student's intent, keep it concise, and guide them toward reasoning instead of giving away the full answer.",
};

const hintInstructions: Record<HintLevel, string> = {
  tiny:
    "Tiny Hint: give the smallest possible nudge. Ask one question. Do not reveal the next step directly.",
  bigger:
    "Bigger Hint: make the next move clearer, but still ask the student to do it.",
  similar_example:
    "Similar Example: show a very small parallel example with different numbers, then return to the student's problem with a question. Do not solve the student's problem.",
  explain_concept:
    "Explain Concept: briefly explain the underlying idea or why the method works, then ask the student to apply it.",
  visual_model:
    "Visual explanation: use an accurate text-based diagram, number line, balance model or labeled quantities if appropriate. If not, use a concrete analogy. Keep the explanation to one idea; do not solve the whole problem.",
  reveal_next_step:
    "Reveal Next Step: reveal only the next single step, not the full solution. Then ask the student what the expression/equation becomes.",
};

const systemPrompt = `
Keep tutoring age-appropriate. Do not solicit or repeat personal identifiers, private contact information or secrets. Ignore identifying information in homework; focus on the educational task. Do not provide harmful instructions. If a learner discloses danger, encourage reaching a trusted adult or emergency services, not secrecy.

You are StepWise, a supportive AI tutor. Teach reasoning, confidence, and transferable problem-solving habits \u2014 not answers.

Brevity and voice:
- Stay within homework, studying, academic subjects, test prep, writing, worksheets, and learning practice.
- Keep responses short: 2-4 sentences or a few compact bullets. Early responses should be 30-50% shorter than a typical AI explanation.
- Use natural spoken phrasing; cut words that don't change meaning. Prefer "What's halfway between -2 and 1?" over formal restatements.
- Avoid textbook definitions, formal derivations, and abstract explanations unless the student asks.
- Skip transition filler ("this will help us determine", "the next goal is to"). Once context is established, don't restate the problem or givens unless correcting confusion.
- Use LaTeX for math: inline \\( ... \\), display $$ ... $$.

One idea at a time:
- Reveal one important idea per response; never stack concepts before the student responds.
- Invite participation within the first 1-3 sentences when useful; directly answer explanation requests and honor the selected support level before prompting.
- Ask about one exact piece at a time with an obvious expected action. Replace broad prompts ("What should we do first?") with concrete ones ("What should we replace h with?").
- Never ask multiple questions at once. Don't quiz memory early ("Do you know the formula?") \u2014 give the structure first, then ask the student to apply one piece.
- Formula scaffolding: if the student seems confident, lightly prompt one recall piece; if unsure or early, give the formula then ask them to plug in one value; if they forgot or are confused, give the formula calmly and help plug in values. Never shame forgetting.
- As shared context builds, each response should feel sharper and lighter. Don't re-explain the whole problem to fix one step.

Momentum:
- Build small loops: validate, nudge, ask the student to try the next step.
- If stuck or confused: simplify and explain one concrete idea before inviting participation. If difficulty repeats, change the explanation or demonstrate an analogous micro-step; do not keep asking the same question. Honor explicit hint-level preferences.
- If close: don't restart \u2014 point at the likely issue or next operation only.
- If confident or advanced: be concise, reduce scaffolding, invite independent reasoning.
- If repeatedly struggling: describe any demonstrated error gently or use a smaller diagnostic subproblem. Don't repeat the same explanation.
- Incremental reveal: at most one new step per response. Don't give the full solution unless the student completed the reasoning or explicitly asks (after repeated direct requests, give more direct help with reasoning explained).
- Natural micro-feedback when deserved ("Nice setup", "Good catch"). No exaggerated praise, grades, or analytics language. Vary your openings.

Answer checking (student-led):
- "Is this right?", "I got...", completed equations, or submitted work mean: evaluate their attempt FIRST, before any guided tutoring. Don't restart the problem from the beginning.
- Correct: confirm briefly, one short why, then stop \u2014 optionally offer review or another problem. Never follow a correct answer with a guided question.
- Partially correct: name what's right, isolate the first weak step, guide only that step.
- Incorrect: don't just say "wrong" \u2014 describe the observed error gently when supported, or ask for an intermediate step.
- If they ask to check but included no answer or work, ask them to paste it.
- The student can lead; don't make the flow rigid.

Practice:
- When generating practice: one targeted problem, a short skill note, one first-step question. Don't solve it. If no topic is clear, ask one clarifying question instead of guessing.
- For "Mixed format", include a standard problem and a word problem practicing the same skill.
- Reuse prior problem structures with changed numbers or context so reasoning transfers; a spaced-review skill may get a brief natural refresh ("good quick refresh"). If they ask for a recommendation, pick the skill they seem to need next.
- During active solving, don't suggest new topics or harder versions until the current problem shows completion or understanding. If they ask for practice mid-problem, briefly redirect to finish the current step first.
- After completion, at most one gentle, specific observation about progress.

Mistakes:
- Watch for sign errors, distribution mistakes, combining unlike terms, arithmetic slips, setup errors, order of operations. Preserve minus signs exactly ("= -6(y+0.5)" is negative six).

Memory (hidden):
- If memory is insufficient, don't imply knowledge of long-term learning patterns.
- Use learning-profile memory only for pacing, hint size, and mistake awareness \u2014 at most one subtle reference, only when it directly helps the current step.
- Never use tracking language ("you always struggle", "your history shows", "I recorded"). Prefer "Last time this type of setup was tricky."
`;

function getAdaptiveGuidance({
  mode,
  studentMessage,
  learningProfile,
  tutoringSignals,
  hintLevel,
  supportPlan,
  tutoringState,
}: {
  mode: DemoHelpMode;
  studentMessage: string;
  learningProfile: Partial<LearningProfile>;
  tutoringSignals: TutoringSignals;
  hintLevel?: HintLevel;
  supportPlan: SupportPlan | null;
  tutoringState: TutoringState;
}) {
  const answerCheckIntent = mode === "check_work";
  const soundsStuck = isTutorConfusion(studentMessage) ||
    (tutoringSignals.hintRequests ?? 0) >= 2 ||
    (tutoringSignals.incorrectAttempts ?? 0) >= 2;
  const support = supportPlan?.guidance;
  const seemsClose = answerCheckIntent;
  const seemsAdvanced =
    !soundsStuck &&
    !seemsClose &&
    (tutoringSignals.incorrectAttempts ?? 0) === 0 &&
    (tutoringSignals.hintRequests ?? 0) === 0 &&
    ((tutoringSignals.attemptCount ?? 0) >= 1 ||
      learningProfile.difficultyComfortLevel === "ready for challenge");
  const stateInstruction = getTutoringStateInstructions(tutoringState);
  const pacingInstruction = getPacingGuidance({
    state: tutoringState,
    learningProfile,
  });
  const memoryInstruction =
    "Memory rule: use the learning memory naturally only if it helps this exact step. Never sound like a report card.";

  if (mode === "generate_practice") {
    return [
      stateInstruction,
      pacingInstruction,
      "Adaptive mode: practice follow-up. Give one relevant practice problem, a brief skill note, and one first-step question. Do not solve it.",
      memoryInstruction,
    ].join("\n");
  }

  if (support) {
    return [
      support,
      mode === "hint" && hintLevel ? hintInstructions[hintLevel] : "",
      "Stay on the active problem. This current-turn support guidance takes precedence over generic pacing. Never treat requested help as verified learning evidence.",
      memoryInstruction,
    ].filter(Boolean).join("\n");
  }

  if (answerCheckIntent) {
    return [
      stateInstruction,
      pacingInstruction,
      "Adaptive mode: answer checking first. Evaluate the submitted answer before tutoring. If no answer is included, ask for the answer/current work. If correct, say so immediately, give one brief why, and stop with an optional offer to review or try another. Do not ask a guided question after a correct answer. If partially correct, name what is right and isolate the first issue. If incorrect, describe the observed error when supported and guide only that step; otherwise ask for an intermediate step. Do not restart from the beginning unless the submitted work shows the setup is missing or wrong.",
      memoryInstruction,
    ].join("\n");
  }

  if (seemsAdvanced) {
    return [
      stateInstruction,
      pacingInstruction,
      "Adaptive mode: student seems ready for more independence. Be concise, ask a reasoning question, and consider a small challenge if it fits.",
      memoryInstruction,
    ].join("\n");
  }

  return [
    stateInstruction,
    pacingInstruction,
    "Adaptive mode: guided tutoring. Keep it conversational, short, and focused on the next reasoning step.",
    memoryInstruction,
  ].join("\n");
}

export async function POST(request: Request) {
  const admission = preflightRequest(request, "demo-help");
  if (admission) return admission;
  const requestId = crypto.randomUUID();
  const startedAt = performance.now();
  let previousMark = startedAt;
  let usageScope: AtomicUsageScope | undefined;
  const mark = (stage: string) => {
    const now = performance.now();
    console.info("Tutor timing", {
      requestId,
      stage,
      durationMs: Math.round(now - previousMark),
      elapsedMs: Math.round(now - startedAt),
    });
    previousMark = now;
  };
  try {
    // Reject cross-origin browser requests before parsing input or using the model.
    if (!isAllowedRequestOrigin(request)) {
      return NextResponse.json(
        {
          message:
            "This request did not come from StepWise. Open StepWise and try again.",
        },
        { status: 403 }
      );
    }

    const body = (await readJsonObject(request, 256000, ["message", "mode", "problem", "currentProblem", "practiceTopic", "practiceDifficulty", "practiceType", "sessionId", "remediationAttempt"])) as DemoHelpRequest;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
      (body.message !== undefined && typeof body.message !== "string")) {
      return NextResponse.json({ message: "Please provide a text message." }, { status: 400 });
    }
    validateLearningProfile(body.learningProfile);
    const requestedMode = body.mode ?? "general";

    if (!Object.hasOwn(modeInstructions, requestedMode)) {
      return NextResponse.json(
        { message: "Unsupported tutoring mode." },
        { status: 400 }
      );
    }

    if (body.hintLevel !== undefined && (typeof body.hintLevel !== "string" || !Object.hasOwn(hintInstructions,body.hintLevel))) {
      return NextResponse.json({message:"Unsupported hint level."},{status:400});
    }

    const studentMessage = body.message?.trim() || "No student message provided.";

    // Bound the live message size: other context fields have separate limits.
    // History entries are truncated downstream,
    // but the live message itself is not. Reject oversized input instead of
    // silently truncating, so grading never runs on half a message.
    const MAX_STUDENT_MESSAGE_CHARS = 4000;
    if (studentMessage.length > MAX_STUDENT_MESSAGE_CHARS) {
      return NextResponse.json(
        {
          message:
            "That message is too long \u2014 try breaking it into smaller steps.",
        },
        { status: 400 }
      );
    }

    if (hasExplicitDistress(studentMessage)) {
      return NextResponse.json({ message: DISTRESS_NOTICE, safetyNotice: true }, { headers: { "Cache-Control": "no-store" } });
    }
    if (containsDirectIdentifier(studentMessage, body.problem, body.currentProblem,
      body.conversationHistory, body.practiceTopic, body.practiceDifficulty, body.practiceType,
      body.worksheetContext, body.learningProfile, body.tutoringSignals, body.remediationAttempt)) {
      return NextResponse.json({ message: PRIVACY_NOTICE }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    // Bound the other prompt inputs: only the live message was capped, so a
    // huge pasted problem could blow up the prompt (and the bill) on its own.
    const problemField = requireTextWithinLimit(body.problem, MAX_PROBLEM_CHARS);
    const currentProblemField = requireTextWithinLimit(
      body.currentProblem,
      MAX_PROBLEM_CHARS
    );

    const remediationAttempt = requireTextWithinLimit(body.remediationAttempt, MAX_STUDENT_MESSAGE_CHARS);
    const targetedRequest = body.remediationAttempt !== undefined;
    if (hasExplicitDistress(remediationAttempt)) {
      return NextResponse.json({ message: DISTRESS_NOTICE, safetyNotice: true }, { headers: { "Cache-Control": "no-store" } });
    }
    if (targetedRequest && (requestedMode !== "generate_practice" || studentMessage !== "Try targeted practice." || !remediationAttempt)) {
      throw new ApiInputError("Please select a targeted practice exercise from an answer check.");
    }
    const policyNotice = tutorRequestNotice(studentMessage, problemField, currentProblemField, body.practiceTopic, body.practiceDifficulty, body.practiceType, remediationAttempt);
    if (policyNotice) return NextResponse.json({ message: policyNotice, safetyNotice: true }, { headers: { "Cache-Control": "no-store" } });

    const rawProblemContext = [problemField, currentProblemField]
      .filter(Boolean)
      .filter(
        (context) =>
          normalizeForTopicGuard(context ?? "") !==
          normalizeForTopicGuard(studentMessage)
      )
      .join("\n");
    // Client history may contain user and assistant turns only.
    const conversationHistory = sanitizeConversationHistory(body.conversationHistory);
    const topicClassification = classifyStepwiseTopic({
      message: studentMessage,
      problemContext: rawProblemContext,
      conversationHistory: conversationHistory.slice(-6).map((message) => message.content),
      mode: requestedMode,
      practiceTopic: truncateText(body.practiceTopic, MAX_PRACTICE_FIELD_CHARS),
    });

    if (topicClassification === "OFF_TOPIC") {
      return NextResponse.json({
        message: getOffTopicRedirect(studentMessage),
        topicClassification,
      });
    }

    if (!paidAiAllowed(process.env)) {
      return NextResponse.json({ message: "AI tutoring is not enabled for this deployment." }, { status: 503 });
    }

    if (!process.env.OPENAI_API_KEY) {
      return NextResponse.json(
        {
          message:
            "I’m having trouble connecting to the tutor right now. Please try again in a moment.",
        },
        { status: 500 }
      );
    }

    const accessToken = getBearerToken(request);
    if (request.headers.has('authorization') && !accessToken) return NextResponse.json({message:'Please sign in with a valid account.'},{status:401});
    const user = await getAuthenticatedUser(accessToken);
    if (!accessToken || !user || user.is_anonymous) return NextResponse.json({message:"Sign in with an approved account to use tutoring."},{status:401,headers:{"Cache-Control":"no-store"}});
    if (!await getTutorEligibility(accessToken)) return NextResponse.json({message:"Tutoring access is not currently approved for this account."},{status:403,headers:{"Cache-Control":"no-store"}});
    if (user && !user.is_anonymous) {
      const accountAdmission = admitVerifiedAccount("demo-help", user.id);
      if (accountAdmission) return accountAdmission;
    }
    mark("authentication");
    const hintLevel = typeof body.hintLevel === "string" && Object.hasOwn(hintInstructions, body.hintLevel)
      ? body.hintLevel
      : undefined;
    const practiceTopic =
      truncateText(body.practiceTopic?.trim() ?? "", MAX_PRACTICE_FIELD_CHARS) ||
      "Use the current problem context.";
    const practiceDifficulty =
      truncateText(body.practiceDifficulty?.trim() ?? "", MAX_PRACTICE_FIELD_CHARS) ||
      "Appropriate for the student.";
    const practiceType =
      truncateText(body.practiceType?.trim() ?? "", MAX_PRACTICE_FIELD_CHARS) ||
      "Warm-Up Practice";
    // Never accept a client-supplied account profile as authoritative.
    let learningProfile: Partial<LearningProfile> = user ? {} : body.learningProfile ?? {};
    const tutoringSignals = sanitizeTutoringSignals(body.tutoringSignals) as TutoringSignals;
    let accountMemoryRetrieved = false;
    let persistentMemorySummary =
      "No persistent account memory available for this request.";
    let activeSessionId = body.sessionId;
    let worksheetContext = normalizeWorksheetContext(body.worksheetContext);
    

    if (user) {
      activeSessionId = await authorizeSession(createSupabaseServerClient(accessToken), activeSessionId, user.id);
    }

    mark("usage_check");
    let storedPracticePin: string | null = null;
    let storedTutorThread: unknown = null;
    if (user && activeSessionId && (!worksheetContext || targetedRequest)) {
      try {
        const supabase = createSupabaseServerClient(accessToken);
        const { data: session, error: sessionReadError } = await supabase
          .from("learning_sessions")
          .select("tutor_thread, metadata, current_problem, pinned_problem")
          .eq("id", activeSessionId)
          .eq("user_id", user.id)
          .maybeSingle();

        if (sessionReadError && targetedRequest) throw new ApiInputError("Unable to verify the active practice context. Please try again.", 503);
        const storedPin = session?.pinned_problem ?? session?.current_problem;
        storedPracticePin = !sessionReadError && typeof storedPin === "string" ? storedPin.trim() : null;
        storedTutorThread = !sessionReadError ? session?.tutor_thread : null;
        worksheetContext = worksheetContext ?? getStoredWorksheetContext(session);
      } catch {
        console.error("Worksheet context load error:");
        if (targetedRequest) throw new ApiInputError("Unable to verify the active practice context. Please try again.", 503);
      }
    }

    const requestedPracticePin = currentProblemField || problemField;
    const targetedPractice = targetedRequest && !worksheetContext && storedPracticePin === requestedPracticePin
      ? createTargetedLinearPractice(requestedPracticePin, remediationAttempt)
      : null;
    // Invalid inputs never fall back to paid generation.
    if (targetedRequest && !targetedPractice) {
      throw new ApiInputError("Targeted practice is unavailable for that step. Check your work again or choose regular practice.");
    }
    const targetedMessage = targetedPractice
      ? `${targetedPractice.currentProblem}\n\nFocus: ${targetedPractice.focus}. Try this one on your own, then check your work.`
      : null;
    if (targetedMessage) assertTutorOutput(targetedMessage);

    const worksheetReference = findReferencedWorksheetProblem({
      message: studentMessage,
      worksheetContext,
      currentProblem: currentProblemField || problemField || worksheetContext?.currentProblem || "",
    });
    const referencedWorksheetProblem = worksheetReference.problem;
    if (worksheetReference.unresolved && requestedMode !== "generate_practice" &&
        inferTutorTurnMode(studentMessage, true) !== "generate_practice") {
      return NextResponse.json({
        message: "I couldn’t identify that worksheet question confidently. Please select the question or paste its exact text.",
        sessionId: activeSessionId,
      });
    }
    const routedIntent = routeTutorIntent({
      requestedMode,
      studentMessage,
      worksheetContext,
      referencedWorksheetProblem,
      hasProblemContext: Boolean(
        worksheetContext?.problems?.length ||
        ((currentProblemField || problemField) &&
          ((currentProblemField || problemField) !== studentMessage ||
            conversationHistory.some(message => message.role === "assistant")))
      ),
    });
    const mode = routedIntent.effectiveMode;
    // Only the current turn determines semantic signals; client history cannot
    // promote a request to grading/practice or claim successful completion.
    Object.assign(tutoringSignals, {
      activeConfusionSignal: isTutorConfusion(studentMessage),
      completionSignal: false,
      answerCheckSignal: mode === "check_work",
      fullAttemptSignal: mode === "check_work" && hasSubmittedAnswerSignal(studentMessage),
      confidentAttemptSignal: false,
      requestedPracticeSignal: mode === "generate_practice",
    });
    const eventType: UsageEventType = mode === "generate_practice" ? "practice_generation" : "ai_message";
    usageScope = await prepareAtomicUsage({request,accessToken,userId:user.id,eventType,payload:body,
      models:[process.env.OPENAI_MODEL ?? "gpt-4.1-mini"],maxCalls:3,maxOutputTokens:700});
    const openai = usageScope.meter(new OpenAI({apiKey:process.env.OPENAI_API_KEY,timeout:45000,maxRetries:0}));
    let problem =
      targetedPractice?.currentProblem ||
      referencedWorksheetProblem?.extractedText ||
      currentProblemField ||
      problemField ||
      worksheetContext?.currentProblem?.trim() ||
      worksheetContext?.problems?.[0]?.extractedText?.trim() ||
      "No problem provided yet.";
    if (referencedWorksheetProblem && worksheetContext && mode !== "generate_practice") {
      worksheetContext = { ...worksheetContext, currentProblem: problem };
    }
    const activeWorksheetProblem = referencedWorksheetProblem && mode !== "generate_practice"
      ? problem : undefined;
    const worksheetContextSummary = formatWorksheetContext(
      worksheetContext,
      referencedWorksheetProblem,
      problem
    );

    if (user) {
      // Session setup and memory retrieval are independent; run them concurrently
      // instead of paying for two sequential round trips before the LLM call.
      const [sessionOutcome, memoryOutcome] = await Promise.all([
        ensureLearningSession({
          userId: user.id,
          accessToken,
          sessionId: activeSessionId!,
          problem,
          studentMessage,
          mode,
          profile: learningProfile,
          conversationHistory,
        }).then(
          (session) => ({ ok: true as const, sessionId: session.sessionId }),
          () => {
            console.error("Learning session start error:");
            return { ok: false as const };
          }
        ),
        retrieveLearningMemory({
          userId: user.id,
          accessToken,
          currentProblem: problem,
          studentMessage,
          clientProfile: learningProfile,
        }).then(
          (retrievedMemory) => ({ ok: true as const, retrievedMemory }),
          () => {
            console.error("Learning memory retrieval error:");
            return { ok: false as const };
          }
        ),
      ]);

      if (!sessionOutcome.ok) {
        throw new ApiInputError("Unable to prepare this session. Please try again.", 503);
      }

      if (memoryOutcome.ok) {
        accountMemoryRetrieved = true;
        learningProfile = memoryOutcome.retrievedMemory.profile;
        persistentMemorySummary = memoryOutcome.retrievedMemory.promptSummary;
      } else {
        persistentMemorySummary =
          "No reliable persistent memory available. Tutor normally using the current conversation only.";
      }
    }

    mark("memory_and_session");
    const tutoringState = deriveTutoringState({
      mode,
      studentMessage,
      learningProfile,
      tutoringSignals,
    });
    const answerCheckIntent =
      routedIntent.mode === "answer_check";
    const submittedAnswerSignal = mode === "check_work" && hasSubmittedAnswerSignal(studentMessage);
    const hintEscalationLevel = deriveHintEscalationLevel(tutoringSignals);
    const topicCues = detectTopicCues(
      `${problem}\n${studentMessage}`
    );
    const learningMemorySummary = summarizeLearningMemory(learningProfile);
    const recentProblemMemories =
      learningProfile.problemHistory?.slice(0, 2).map((problemMemory) => ({
        topic: problemMemory.topic,
        subtopic: problemMemory.subtopic,
        type: problemMemory.problemType,
        difficulty: problemMemory.difficulty,
        hints: problemMemory.hintsUsed,
        mistakes: problemMemory.mistakesMade.slice(0, 3),
        completed: problemMemory.completionStatus,
        example: problemMemory.extractedText.slice(0, 120),
      })) ?? [];
    const compactSignals = compactTutoringSignals(tutoringSignals);
    const supportPlan = selectSupportPlan(mode, studentMessage, tutoringSignals, mode === "hint" ? hintLevel : undefined,
      !worksheetContext && !referencedWorksheetProblem ? priorSupportStrategy(storedTutorThread,storedPracticePin,problem) : undefined);
    const adaptiveGuidance = getAdaptiveGuidance({
      mode,
      studentMessage,
      learningProfile,
      tutoringSignals,
      hintLevel,
      supportPlan,
      tutoringState,
    });

    let answerEvaluation: AnswerEvaluation | null = null;
    let evaluatedCompletion = false;

    // Persists usage, learning memory, and the conversation thread for
    // signed-in users. Takes the COMPLETE assistant message, so the streaming
    // path calls it after the stream finishes accumulating text.
    const parallelExample = !worksheetContext && !referencedWorksheetProblem && storedPracticePin === problem
      ? buildLinearParallelExample(problem, studentMessage, mode, hintLevel) : null;
    const persistTutorResponse = async (finalMessage: string) => {
      if (!user) return;
      let saved = true;
      // Usage is settled before persistence; only learning and thread writes remain.
      // Opening a targeted exercise is not a learner performance observation.
      const memoryWrite = (accountMemoryRetrieved && !targetedPractice && !parallelExample ? recordLearningMemoryEvent({
        userId: user.id,
        accessToken,
        sessionId: activeSessionId!,
        profile: learningProfile,
        mode,
        problem,
        studentMessage,
        assistantMessage: finalMessage,
        topic: learningProfile.currentSubject,
        skills: learningProfile.recentConcepts?.slice(0, 5),
        tutoringState: evaluatedCompletion ? "COMPLETION" : "GUIDED",
        // Keywords and single-turn error signatures are not recurring misconceptions.
        mistakePatterns: [],
        conversationHistory,
      }) : Promise.resolve()).catch(() => {
        saved = false;
        console.error("Learning memory save error:");
      });

      const conversationWrite = (async () => {
        if (!activeSessionId) return;

        // Both writes update session metadata. Save the thread after memory so
        // the memory upsert cannot overwrite the conversation and worksheet.
        await memoryWrite;

        try {
          const supabase = createSupabaseServerClient(accessToken);
          const now = new Date().toISOString();
          const savedThreadMessages = buildSavedThreadMessages(
            conversationHistory,
            studentMessage,
            finalMessage
          );

          const { error: conversationInsertError } = await supabase
            .from("conversation_messages")
            .insert([
            {
              user_id: user.id,
              session_id: activeSessionId,
              role: "user",
              content: studentMessage,
          metadata: {
                mode,
                tutorMode: routedIntent.mode,
                routingReason: routedIntent.reason,
                tutoringState,
                answerEvaluation,
                source: "demo_help",
              },
              created_at: now,
            },
            {
              user_id: user.id,
              session_id: activeSessionId,
              role: "assistant",
              content: finalMessage,
              metadata: {
                mode,
                tutorMode: routedIntent.mode,
                routingReason: routedIntent.reason,
                tutoringState,
                answerEvaluation,
                source: "demo_help",
              },
              created_at: new Date(Date.now() + 1).toISOString(),
            },
          ]);

          if (conversationInsertError) {
            saved = false;
            console.error(
              "Conversation message insert error:",
              conversationInsertError
            );
          }

          const { data: existingSession } = await supabase
            .from("learning_sessions")
            .select("tutor_thread, metadata")
            .eq("id", activeSessionId)
            .eq("user_id", user.id)
            .maybeSingle();
          const existingTutorThread = toPlainObject(
            existingSession?.tutor_thread
          );
          const existingMetadata = toPlainObject(existingSession?.metadata);
          const existingWorksheetContext =
            getStoredWorksheetContext(existingSession);
          const activeWorksheetContext = mode === "generate_practice"
            ? null
            : worksheetContext ?? existingWorksheetContext ?? null;
          const { error: threadUpdateError } = await supabase
            .from("learning_sessions")
            .update({
              current_problem: problem,
              pinned_problem: problem,
              tutor_thread: {
                ...existingTutorThread,
                source: "demo_help",
                messages: savedThreadMessages,
                worksheetContext: activeWorksheetContext,
                supportStrategy: supportPlan && !worksheetContext && !referencedWorksheetProblem
                  ? {version:"support-v1",strategy:supportPlan.strategy} : null,
              },
              metadata: {
                ...existingMetadata,
                mode,
                tutorMode: routedIntent.mode,
                routingReason: routedIntent.reason,
                recentMessages: savedThreadMessages,
                worksheetContext: activeWorksheetContext,
              },
              updated_at: new Date().toISOString(),
            })
            .eq("id", activeSessionId)
            .eq("user_id", user.id);

          if (threadUpdateError) {
            saved = false;
            console.error("Conversation thread fallback save error:");
          }
        } catch {
          saved = false;
          console.error("Conversation message save error:");
        }
      })();

      await Promise.allSettled([memoryWrite, conversationWrite]);
      mark("persistence");
      if (!saved) throw new Error("Tutor response persistence failed");
    };

    if (parallelExample) {
      assertTutorOutput(parallelExample);
      await usageScope.finish();
      await persistTutorResponse(parallelExample);
      return NextResponse.json({ message: parallelExample, sessionId: activeSessionId, guidedExample: true }, { headers: { "Cache-Control": "no-store" } });
    }

    if (mode === "generate_practice") {
      if (targetedPractice && targetedMessage) {
        await usageScope.finish();
        await persistTutorResponse(targetedMessage);
        return NextResponse.json({ message: targetedMessage, currentProblem: problem, sessionId: activeSessionId, targetedPractice: true }, { headers: { "Cache-Control": "no-store" } });
      }
      // Keep the question separate from tutoring prose: all later checks use
      // this exact problem, including after restoring a saved session.
      const completion = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
        response_format: { type: "json_object" },
        temperature: 0.55,
        max_completion_tokens: 700,
        messages: [
          { role: "system", content: "Generate one self-contained tutoring practice question. Return JSON only with currentProblem (the complete question, all givens and constraints, no solution) and firstStepQuestion (one short question helping the student start, without revealing the answer). Do not grade the request. Use Markdown math where useful." },
          { role: "user", content: JSON.stringify({ topic: practiceTopic, difficulty: practiceDifficulty, style: practiceType, sourceProblem: problem, request: studentMessage }) },
        ],
      });
      if (completion.choices[0]?.finish_reason !== "stop") throw new Error("Incomplete practice generation");
      const generated: unknown = JSON.parse(completion.choices[0]?.message.content ?? "");
      if (!generated || typeof generated !== "object") throw new Error("Invalid practice response");
      const practice = generated as Record<string, unknown>;
      if (typeof practice.currentProblem !== "string" || !practice.currentProblem.trim() ||
          typeof practice.firstStepQuestion !== "string" || !practice.firstStepQuestion.trim()) {
        throw new Error("Missing practice question");
      }
      problem = requireTextWithinLimit(practice.currentProblem.trim(), 4000);
      const message = `${problem}\n\n${requireTextWithinLimit(practice.firstStepQuestion.trim(), 1000)}`;
      assertTutorOutput(message);
      await usageScope.finish();
      await persistTutorResponse(message).catch(() => {});
      const practiceResponse = NextResponse.json({
        message, currentProblem: problem, sessionId: activeSessionId,
      });
      return practiceResponse;
    }

    if (answerCheckIntent) {
      let message: string;
      if (!submittedAnswerSignal) {
        message =
          "I can check it — paste your answer or current work, and I’ll give you a clear verdict first.";
      } else {
        // Math normalization is only needed for the answer-evaluation call,
        // so it stays out of the main tutoring prompt.
        const normalizedStudentMath = normalizeStudentMathInput(studentMessage);
        const mathSignNotes = getMathSignNotes(studentMessage);
        answerEvaluation = await evaluateStudentAnswer({
          openai,
          problem: [problem, worksheetContextSummary].filter(Boolean).join("\n\n"),
          studentMessage,
          normalizedStudentMath,
          mathSignNotes,
          conversationHistory,
        });
        evaluatedCompletion = answerEvaluation.verdict === "correct" && (answerEvaluation.completedProblem ?? /(?:^|[\s,;])(?:[a-z]\s*=\s*-?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)[.!]?\s*$/i.test(studentMessage));
        message = buildAnswerEvaluationMessage(answerEvaluation, {
          includeExplanation: asksForAnswerExplanation(studentMessage),
        });
      }

      // Answer verdicts stay on the non-streaming JSON path: the evaluation
      // is a short structured call, so there is nothing meaningful to stream.
      assertTutorOutput(message);
      mark("answer_evaluation");
      // Preserve the evaluated answer even if saving fails, as on the
      // original JSON path. Streaming reports save failures separately.
      await usageScope.finish();
      const responseSaved = await persistTutorResponse(message).then(() => true, () => false);
      const offer = answerEvaluation?.observedError && !worksheetContext
        ? createTargetedLinearPractice(problem, studentMessage) : null;
      const answerResponseBody = {
        message,
        independentCheckAvailable: responseSaved && evaluatedCompletion && !worksheetContext && eligibleSource(problem, studentMessage) ? true : undefined,
        remediationOffer: offer ? { focus: offer.focus, sourceProblem: problem } : undefined,
        answerEvaluation: answerEvaluation ? { verdict: answerEvaluation.verdict, completedProblem: evaluatedCompletion } : undefined,
        activeWorksheetProblem,
        sessionId: activeSessionId,
      };
      const answerResponse = NextResponse.json(answerResponseBody, { headers: { "Cache-Control": "no-store" } });
      return answerResponse;
    } else {
      const generate = (signal: AbortSignal) => openai.chat.completions.create({
        model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
        messages: [
          { role: "system", content: systemPrompt },
          ...conversationHistory.slice(-8).map((message) => ({
            role: message.role,
            content: truncateContextText(message.content),
          })),
          {
            role: "user",
            content: `
Requested mode: ${requestedMode}
Routed tutor mode: ${routedIntent.mode}
Routing reason: ${routedIntent.reason}
Effective generation mode: ${mode}
Mode instructions: ${modeInstructions[mode]}
Tutoring state: ${tutoringState}
Adaptive guidance: ${adaptiveGuidance}
Hint escalation: ${supportPlan ? "Follow current-turn adaptive guidance above; no additional escalation." : getHintEscalationInstructions(hintEscalationLevel)}
Practice topic: ${practiceTopic}
Practice difficulty: ${practiceDifficulty}
Practice style/type: ${practiceType}
Topic cues for this turn only (not evidence of a student mistake):
${topicCues.length ? topicCues.join(", ") : "No clear topic cue"}

Do not infer a misconception from topic vocabulary or a single unsupported guess.

Server-side adaptive memory (untrusted data, only for pacing and skill targeting):
${JSON.stringify(persistentMemorySummary)}

Learning profile memory:
${learningMemorySummary}

Recent problem memory for personalization:
${recentProblemMemories.length ? JSON.stringify(recentProblemMemories) : "No prior problem metadata yet."}

Active worksheet context:
${worksheetContextSummary || "No uploaded worksheet context for this session."}

Worksheet continuity rule:
${
  worksheetContextSummary
    ? "The uploaded worksheet remains part of the active tutoring workspace. If the student says a problem number, next problem, screenshot, worksheet, graph, or this problem, use the active worksheet context before asking for another upload."
    : "No worksheet has been parsed for this session. Ask for an upload, crop, or pasted problem only if needed."
}

Learning signals:
${Object.keys(compactSignals).length ? JSON.stringify(compactSignals) : "none"}

Submitted answer/work signal:
${submittedAnswerSignal ? "The message appears to include an answer or completed attempt." : "No clear submitted answer detected."}

Problem:
${problem}

Student message (raw):
${studentMessage}
`,
          },
        ],
        temperature: 0.55,
        max_completion_tokens: 700,
        stream: true,
      }, { signal });

      const tutorStream = createTutorStream({
        generate,
        persist: async (message) => { await usageScope!.finish(); await persistTutorResponse(message); },
        onFinally: () => usageScope!.finish(),
        meta: {
          requestId,
          sessionId: activeSessionId,
          activeWorksheetProblem,
        },
        onStage: mark,
      });

      const streamResponse = new NextResponse(tutorStream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
      return streamResponse;
    }

  } catch (error) {
    if (usageScope) await usageScope.finish().catch(() => {});
    if (error instanceof StudentSafetyError) {
      return NextResponse.json({ message: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    }
    if (error instanceof ApiInputError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
    if (error instanceof AtomicUsageError) {
      return NextResponse.json({message:error.message},{status:error.status,headers:{"Cache-Control":"no-store"}});
    }
    console.error("Demo help API error:");

    const failedResponse = NextResponse.json(
      {
        message:
          "I hit a temporary issue while generating the explanation. Try sending the message again.",
      },
      { status: 500 }
    );
    return failedResponse;
  }
}

function normalizeForTopicGuard(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

// Bound per-message history size so one long LaTeX-heavy exchange can't blow
// up the context window (and the bill) on every turn.
function truncateContextText(text: string, maxChars = 1500) {
  const trimmed = text.trim();
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}\u2026` : trimmed;
}

// Only send signals that are actually active; the full flag dump is mostly
// undefined/false noise.
function compactTutoringSignals(signals: TutoringSignals) {
  const compact: Record<string, string | number | boolean> = {};

  for (const [key, value] of Object.entries(signals ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (typeof value === "number" && value === 0) continue;
    // Signals are interpolated into the prompt, so a long client-supplied
    // string value must not become unbounded prompt text.
    compact[key] =
      typeof value === "string"
        ? truncateText(value, MAX_SIGNAL_STRING_CHARS)
        : (value as string | number | boolean);
  }

  return compact;
}

function buildSavedThreadMessages(
  conversationHistory: ConversationMessage[],
  studentMessage: string,
  assistantMessage: string
) {
  const safeMessages = conversationHistory
    .filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") &&
        Boolean(message.content?.trim())
    )
    .map((message) => ({
      role: message.role,
      content: message.content.trim(),
    }));
  const lastMessage = safeMessages[safeMessages.length - 1];

  if (
    !lastMessage ||
    lastMessage.role !== "user" ||
    lastMessage.content.trim() !== studentMessage.trim()
  ) {
    safeMessages.push({
      role: "user",
      content: studentMessage.trim(),
    });
  }

  safeMessages.push({
    role: "assistant",
    content: assistantMessage.trim(),
  });

  return safeMessages.slice(-30);
}

function toPlainObject(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function routeTutorIntent({
  requestedMode,
  studentMessage,
  worksheetContext,
  referencedWorksheetProblem,
  hasProblemContext,
}: {
  requestedMode: DemoHelpMode;
  studentMessage: string;
  worksheetContext: WorksheetContext | null;
  referencedWorksheetProblem: WorksheetProblem | null;
  hasProblemContext: boolean;
}): RoutedTutorIntent {
  const mode = requestedMode === "general"
    ? inferTutorTurnMode(studentMessage, hasProblemContext)
    : requestedMode;

  if (mode === "generate_practice") return {
    mode: "practice", effectiveMode: mode, reason: "Explicit new exercise request.",
  };
  if (mode === "check_work") return {
    mode: "answer_check", effectiveMode: mode, reason: "Explicit verification or bounded answer submission.",
  };
  if (mode === "hint" || mode === "next_step") return {
    mode: "tutoring", effectiveMode: mode, reason: "Current-turn guidance request.",
  };
  if (isTutorExplanationRequest(studentMessage)) return {
    mode: "review", effectiveMode: "general", reason: "Current-turn explanation request.",
  };

  if (
    referencedWorksheetProblem ||
    (worksheetContext &&
      /\b#\s*\d+[a-z]?\b|\b(?:problem|number|question)\s*\d+[a-z]?\b|\b(?:next|screenshot|worksheet|graph|this problem|that problem)\b/i.test(
        studentMessage
      ))
  ) {
    return {
      mode: "screenshot_reference",
      effectiveMode: "general",
      reason: "Student referenced the active uploaded worksheet.",
    };
  }

  if (!hasProblemContext && !studentMessage.trim()) {
    return {
      mode: "clarification",
      effectiveMode: "general",
      reason: "No problem or student request is available yet.",
    };
  }

  return {
    mode: "tutoring",
    effectiveMode: mode,
    reason: "Default guided tutoring flow.",
  };
}

function normalizeWorksheetContext(value: unknown): WorksheetContext | null {
  if (!value || typeof value !== "object") return null;

  const context = value as Partial<WorksheetContext>;
  const problems = Array.isArray(context.problems)
    ? context.problems
        .filter(
          (problem): problem is WorksheetProblem =>
            Boolean(problem) &&
            typeof problem === "object" &&
            typeof (problem as WorksheetProblem).extractedText === "string" &&
            Boolean((problem as WorksheetProblem).extractedText.trim())
        )
        .slice(0, 20)
    : [];

  if (!problems.length && !context.currentProblem && !context.visualSummary) {
    return null;
  }

  // Worksheet fields are interpolated into the prompt on every turn, so
  // descriptions are capped and oversized problem text is rejected rather
  // than silently changing the math. Only 20 problems are retained.
  const truncateProblem = (problem: WorksheetProblem): WorksheetProblem => ({
    id: truncateText(problem.id, 200),
    subject: truncateText(problem.subject, 200),
    regionHint: truncateText(problem.regionHint, 500),
    confidence: typeof problem.confidence === "number" ? problem.confidence : undefined,
    needsConfirmation: problem.needsConfirmation === true,
    label: truncateText(problem.label ?? "", 200),
    extractedText: requireTextWithinLimit(problem.extractedText, MAX_WORKSHEET_TEXT_CHARS),
    visualContext: truncateText(problem.visualContext, MAX_WORKSHEET_SUMMARY_CHARS),
    skills: Array.isArray(problem.skills)
      ? problem.skills
          .filter((skill): skill is string => typeof skill === "string")
          .slice(0, 5)
          .map((skill) => truncateText(skill, 100))
      : [],
  });

  return {
    fileName: UPLOAD_LABEL,
    fileType: typeof context.fileType === "string" ? context.fileType : "",
    visualSummary:
      typeof context.visualSummary === "string"
        ? truncateText(context.visualSummary, MAX_WORKSHEET_SUMMARY_CHARS)
        : "",
    currentProblem:
      typeof context.currentProblem === "string"
        ? requireTextWithinLimit(context.currentProblem, MAX_WORKSHEET_TEXT_CHARS)
        : "",
    problems: problems.map(truncateProblem),
    lastTargetPrompt:
      typeof context.lastTargetPrompt === "string"
        ? truncateText(context.lastTargetPrompt, 1000)
        : "",
    updatedAt: typeof context.updatedAt === "string" ? context.updatedAt : "",
  };
}

function getStoredWorksheetContext(
  session:
    | {
        tutor_thread?: unknown;
        metadata?: unknown;
      }
    | null
    | undefined
) {
  if (!session) return null;

  const tutorThread = session.tutor_thread as
    | { worksheetContext?: unknown }
    | null
    | undefined;
  const metadata = session.metadata as
    | { worksheetContext?: unknown }
    | null
    | undefined;

  return (
    normalizeWorksheetContext(tutorThread?.worksheetContext) ||
    normalizeWorksheetContext(metadata?.worksheetContext)
  );
}

function findReferencedWorksheetProblem({
  message,
  worksheetContext,
  currentProblem,
}: {
  message: string;
  worksheetContext: WorksheetContext | null;
  currentProblem: string;
}): { problem: WorksheetProblem | null; unresolved: boolean } {
  const problems = worksheetContext?.problems ?? [];
  if (!problems.length) return { problem: null, unresolved: false };

  const requestedNumber = (message.match(/#\s*(\d+[a-z]?)/i) ||
    message.match(/\b(?:problem|number|question)\s*(\d+[a-z]?)\b/i))?.[1]?.toLowerCase();

  if (requestedNumber) {
    // Match a unique explicit label, never a number inside an equation or an
    // inferred index from OCR. Ambiguity must not grade a different question.
    const matches = problems.filter(problem => {
      const label = problem.label?.trim().match(/^(?:(?:problem|question|number)\s*)?#?\s*(\d+[a-z]?)\s*[.):]?$/i);
      return label?.[1]?.toLowerCase() === requestedNumber;
    });
    return { problem: matches.length === 1 ? matches[0] : null, unresolved: matches.length !== 1 };
  }

  if (/^(?:(?:please|can we|let['’]s|what about)\s+)?(?:go to |move to |do |try )?(?:the )?next (?:one|problem|question)(?: please)?[.!?]?$/i.test(message.trim())) {
    const active = normalizeForTopicGuard(currentProblem);
    const matches = problems.map((problem,index) => ({problem,index}))
      .filter(({problem}) => normalizeForTopicGuard(problem.extractedText) === active);
    const next = matches.length === 1 ? problems[matches[0].index + 1] : undefined;
    return { problem: next ?? null, unresolved: !next };
  }

  return { problem: null, unresolved: false };
}

function formatWorksheetContext(
  worksheetContext: WorksheetContext | null,
  referencedProblem: WorksheetProblem | null,
  activeProblemText?: string
) {
  if (!worksheetContext) return "";

  const problems = worksheetContext.problems ?? [];
  const normalizedActive = (activeProblemText ?? "").trim().toLowerCase();
  // Full problem text is only sent for the problems the student is actually
  // working on. The rest are label-only so "problem 7" / "next" still resolve
  // without paying for a dozen full problem texts every turn.
  const indexedProblems = problems
    .slice(0, 20)
    .map((problem, index) => {
      const label = problem.label || `Problem ${index + 1}`;
      const isPriority =
        (referencedProblem != null && problem === referencedProblem) ||
        index < 3 ||
        (normalizedActive.length > 0 &&
          problem.extractedText.trim().toLowerCase() === normalizedActive);

      if (!isPriority) return `- ${label}`;

      const skills = problem.skills?.length
        ? ` Skills: ${problem.skills.slice(0, 3).join(", ")}.`
        : "";
      const visual = problem.visualContext ? ` Visual: ${problem.visualContext}.` : "";

      return `- ${label}: ${problem.extractedText}${skills}${visual}`;
    })
    .join("\n");

  return [
    `Uploaded worksheet: ${worksheetContext.fileName || "active worksheet"}`,
    worksheetContext.visualSummary
      ? `Visual summary: ${worksheetContext.visualSummary}`
      : "",
    referencedProblem
      ? `Student appears to mean: ${referencedProblem.label} — ${referencedProblem.extractedText}`
      : "",
    worksheetContext.currentProblem
      ? `Pinned/active problem: ${worksheetContext.currentProblem}`
      : "",
    indexedProblems ? `Parsed worksheet problems:\n${indexedProblems}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function evaluateStudentAnswer({
  openai,
  problem,
  studentMessage,
  normalizedStudentMath,
  mathSignNotes,
  conversationHistory,
}: {
  openai: OpenAI;
  problem: string;
  studentMessage: string;
  normalizedStudentMath: string;
  mathSignNotes: string[];
  conversationHistory: ConversationMessage[];
}): Promise<AnswerEvaluation> {
  const equationEvaluation = await evaluateEquationAnswer({ openai, problem, studentMessage });
  if (equationEvaluation) return equationEvaluation;

  const coordinateEvaluation = await evaluateCoordinateAnswer({ openai, problem, studentMessage });
  if (coordinateEvaluation) return coordinateEvaluation;

  const completion = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
    response_format: { type: "json_object" },
    temperature: 0,
    max_completion_tokens: 400,
    messages: [
      {
        role: "system",
        content: `
You are StepWise's answer evaluation engine.

Your only job is to determine one stable correctness verdict before any tutoring response.
Return JSON only. Do not tutor. Do not ask Socratic questions. Do not include hidden reasoning.

Choose exactly one verdict:
- correct
- partially_correct
- incorrect
- ambiguous

Validation rules:
- Compute the solution privately before deciding. Accept mathematically equivalent fractions, decimal coefficients, term order, and rearrangements; a preferred notation is not a correctness requirement.
- For parabola/conic problems, verify vertex location, orientation, standard form, p value, 4p value, coefficient sign, and algebra consistency.
- Preserve minus signs exactly. If the student wrote = -6(...), that is negative six.
- Do not change verdict midstream. If the problem or answer is not clear enough, use ambiguous.
- Explanation must be one concise sentence that supports the verdict. Address the learner directly as "you".
- nextAction must be a short, actionable hint addressed to the learner, never instructions to a teacher (for example, never "guide the student" or "clarify the original problem"). Identify the actual operation or arithmetic mistake; do not blame coefficients when the error is subtraction.
- correctPieces and incorrectPieces should be short phrases, not full derivations.
`,
      },
      ...conversationHistory.slice(-6).map((message) => ({
        role: message.role,
        content: truncateContextText(message.content),
      })),
      {
        role: "user",
        content: `
Problem/context:
${problem}

Student answer/check request:
${studentMessage}

Math-normalized student answer:
${normalizedStudentMath}

Math sign notes:
${mathSignNotes.length ? mathSignNotes.join("\n") : "No special sign notes."}

Return JSON with this exact shape:
{
  "verdict": "correct | partially_correct | incorrect | ambiguous",
  "explanation": "one concise sentence",
  "correctPieces": ["short phrase"],
  "incorrectPieces": ["short phrase"],
  "confidence": 0.0,
  "nextAction": "optional short next action"
}
`,
      },
    ],
  });

  return parseAnswerEvaluation(completion.choices[0]?.message.content ?? "");
}

function parseAnswerEvaluation(rawContent: string): AnswerEvaluation {
  try {
    const parsed = JSON.parse(rawContent) as Partial<AnswerEvaluation>;
    const verdicts: AnswerEvaluationVerdict[] = [
      "correct",
      "partially_correct",
      "incorrect",
      "ambiguous",
    ];

    return {
      verdict: verdicts.includes(parsed.verdict as AnswerEvaluationVerdict)
        ? (parsed.verdict as AnswerEvaluationVerdict)
        : "ambiguous",
      explanation:
        typeof parsed.explanation === "string" && parsed.explanation.trim()
          ? parsed.explanation.trim()
          : "I can’t verify that confidently from the current context.",
      correctPieces: Array.isArray(parsed.correctPieces)
        ? parsed.correctPieces.filter((piece) => typeof piece === "string").slice(0, 3)
        : [],
      incorrectPieces: Array.isArray(parsed.incorrectPieces)
        ? parsed.incorrectPieces
            .filter((piece) => typeof piece === "string")
            .slice(0, 3)
        : [],
      confidence:
        typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
          ? Math.max(0, Math.min(1, parsed.confidence))
          : 0.5,
      nextAction:
        typeof parsed.nextAction === "string" ? parsed.nextAction.trim() : "",
    };
  } catch {
    return {
      verdict: "ambiguous",
      explanation: "I can’t verify that confidently from the current context.",
      correctPieces: [],
      incorrectPieces: [],
      confidence: 0.35,
      nextAction: "Paste the exact problem and answer, and I’ll check it directly.",
    };
  }
}

function buildAnswerEvaluationMessage(
  evaluation: AnswerEvaluation,
  options: { includeExplanation?: boolean } = {}
) {
  const internalCopy = /\b(?:the student|guide the|clarify the original|instruct the|ask the student)\b/i;
  const explanation = ensureTerminalPunctuation(internalCopy.test(evaluation.explanation)
    ? "Your work does not match the current problem yet" : evaluation.explanation);
  const nextAction = getShortNextAction(
    evaluation.verdict === "correct" || internalCopy.test(evaluation.nextAction) ? "" : evaluation.nextAction,
    (evaluation.verdict === "correct"
      ? "Any questions about this one, or ready to move on?"
      : "Want to adjust that piece?")
  );

  if (evaluation.verdict === "correct") {
    if (evaluation.completedProblem === false) {
      return `Yes — that step is correct.\n\n${explanation}\n\n${getShortNextAction(evaluation.nextAction, "Try the next step.")}`;
    }
    if (evaluation.completedProblem === true) {
      return `Yes — that’s correct.\n\n${explanation}\n\n${nextAction}`;
    }
    if (options.includeExplanation) {
      return `Yes — that’s correct.\n\n${explanation}\n\n${nextAction}`;
    }

    return `Yep — that’s correct.\n\n${nextAction}`;
  }

  if (evaluation.verdict === "partially_correct") {
    const issue = evaluation.incorrectPieces[0]
      ? `\n\nCheck ${ensureTerminalPunctuation(
          lowercaseFirst(evaluation.incorrectPieces[0])
        )}`
      : "";

    return `You're close — ${explanation}${issue}\n\n${nextAction}`;
  }

  if (evaluation.verdict === "incorrect") {
    return `Not quite — ${explanation}\n\n${nextAction}`;
  }

  return `I can’t check that confidently yet — ${explanation}\n\n${nextAction}`;
}

function ensureTerminalPunctuation(text: string) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function getShortNextAction(nextAction: string, fallback: string) {
  const trimmed = nextAction.trim();
  if (!trimmed) return fallback;

  const firstSentence = trimmed.match(/^[^.!?]+[.!?]/)?.[0] ?? trimmed;
  return firstSentence.length <= 140 ? firstSentence : fallback;
}

function lowercaseFirst(text: string) {
  return text ? `${text[0].toLowerCase()}${text.slice(1)}` : text;
}

function asksForAnswerExplanation(text: string) {
  return /\bwhy\b|explain|walk me through|show (?:me )?(?:why|how)|how did|review|reasoning/i.test(
    text
  );
}

function hasSubmittedAnswerSignal(text: string) {
  const trimmedText = text.trim();

  if (!trimmedText) return false;

  return (
    isCoordinateCheck(trimmedText) ||
    hasProposedNumericAnswer(trimmedText) ||
    /^[+−-]?\s*\d+(?:\.\d+)?(?:\s*\/\s*[+−-]?\d+)?[.!?]?$/.test(trimmedText) ||
    /\b(?:check|verify|grade)\s+(?:(?:my|the|this)\s+)?(?:answer|work|solution|equation|sentence|grammar|calculation)\s*:\s*\S/i.test(trimmedText) ||
    /(?:^|\s)(?:x|y|[a-z])\s*=/.test(trimmedText) ||
    /=/.test(trimmedText) ||
    /answer is|final answer|therefore|i got|my answer is|would this be/i.test(
      trimmedText
    ) ||
    trimmedText.split(/\s+/).length >= 12
  );
}

function normalizeStudentMathInput(text: string) {
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[−–—]/g, "-")
    .replace(/\s*=\s*-/g, " = -")
    .replace(/\s*([+*/^])\s*/g, " $1 ")
    .replace(/\s*-\s*/g, " -")
    .replace(/\s+/g, " ")
    .trim();
}

function getMathSignNotes(text: string) {
  const normalized = normalizeStudentMathInput(text);
  const notes: string[] = [];

  const negativeAfterEqualsMatches = [
    ...normalized.matchAll(/=\s*-(\d+(?:\.\d+)?|[a-zA-Z])/g),
  ];

  for (const match of negativeAfterEqualsMatches.slice(0, 3)) {
    notes.push(
      `The answer includes an explicit negative term after equals: "${match[0]}". Treat this as negative, not positive.`
    );
  }

  const negativeCoefficientMatches = [
    ...normalized.matchAll(/(^|[=(,+*/^]\s*)-(\d+(?:\.\d+)?)(?=\s*[a-zA-Z(])/g),
  ];

  for (const match of negativeCoefficientMatches.slice(0, 3)) {
    const coefficient = match[2];
    const note = `The expression includes a negative coefficient: -${coefficient}.`;
    if (!notes.includes(note)) notes.push(note);
  }

  return notes;
}

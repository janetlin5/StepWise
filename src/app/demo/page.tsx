"use client";

import { containsDirectIdentifier, hasExplicitDistress, DISTRESS_NOTICE, PRIVACY_NOTICE, UPLOAD_LABEL, tutorRequestNotice } from "@/lib/studentSafety";

import { accountWorkspaceUser, accountWorkspaceAuthorization } from "@/lib/accountWorkspace";
import { clearAnonymousTranscript } from "@/lib/anonymousTranscript";
import { getHomeworkReadingRegions, getHomeworkImageSize, HOMEWORK_IMAGE_ACCEPT, homeworkImageSelectionError } from "@/lib/homeworkImage";
import { REEXPLAIN_PROMPT, type SupportLevel } from "@/lib/tutorSupport";
import { inferTutorTurnMode, isTutorConfusion } from "@/lib/tutorTurnIntent";
import Link from "next/link";
import { readTutorStream, TutorStreamError } from "@/lib/tutorStreamClient";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createWorkspaceReadFence } from "@/lib/workspaceReadFence";
import type { ChangeEvent, DragEvent, KeyboardEvent, PointerEvent } from "react";
import AccountMenu from "@/components/AccountMenu";
import BrandLogo from "@/components/BrandLogo";
import HelpFeedbackButton from "@/components/HelpFeedbackButton";
import {
  createDefaultLearningProfile,
  updateLearningProfile,
} from "@/lib/learningProfile";
import type { LearningProfile, ProblemSource } from "@/lib/learningProfile";
import {
  deriveTutoringState,
} from "@/lib/tutoringState";
import { supabase } from "@/lib/supabaseClient";

type Message = {
  id: number;
  role: "user" | "assistant";
  content: string;
};

type HelpMode =
  | "hint"
  | "check_work"
  | "next_step"
  | "generate_practice"
  | "general";

type PracticeOptions = {
  hintLevel?: HintLevel;
  practiceTopic?: string;
  practiceDifficulty?: string;
  practiceType?: string;
  remediationAttempt?: string;
};

type HintLevel = SupportLevel;

type HomeworkAnalysisResponse = {
  message?: string;
  currentProblem?: string;
  confidence?: number;
  needsUserSelection?: boolean;
  lowConfidenceReason?: string;
  visualSummary?: string;
  problems?: DetectedHomeworkProblem[];
  sessionId?: string;
  anonymousUsage?: AnonymousUsagePayload;
  used?: number;
  limit?: number;
};

type TutorHelpResponse = {
  safetyNotice?: boolean;
  guidedExample?: boolean;
  activeWorksheetProblem?: string;
  currentProblem?: string;
  independentCheckAvailable?: boolean;
  remediationOffer?: { focus: string; sourceProblem: string };
  targetedPractice?: boolean;
  answerEvaluation?: { verdict: "correct" | "partially_correct" | "incorrect" | "ambiguous"; completedProblem: boolean };
  message?: string;
  anonymousUsage?: AnonymousUsagePayload;
  used?: number;
  limit?: number;
  sessionId?: string;
};

type ConversationSummary = {
  id: string;
  topic: string | null;
  subtopic: string | null;
  status: string;
  current_problem: string | null;
  pinned_problem?: string | null;
  uploaded_assets?: unknown;
  tutor_thread?: unknown;
  metadata?: unknown;
  summary: string | null;
  started_at: string;
  last_message_at?: string | null;
  updated_at: string;
  completed_at?: string | null;
};

type ConversationMessageRow = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

type AnonymousUsagePayload = {
  used: number;
  limit: number;
};

type DetectedHomeworkProblem = {
  id: string;
  label: string;
  extractedText: string;
  confidence: number;
  subject: string;
  skills: string[];
  regionHint: string;
  visualContext: string;
  needsConfirmation: boolean;
};

type WorksheetContext = {
  fileName?: string;
  fileType?: string;
  visualSummary?: string;
  currentProblem?: string;
  problems?: DetectedHomeworkProblem[];
  lastTargetPrompt?: string;
  updatedAt?: string;
};

type CropRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type CropDraft = CropRegion & {
  startX: number;
  startY: number;
};

type LearningRecommendation = {
  title: string;
  description: string;
  topic: string;
  difficulty: string;
  style: string;
  skills: string[];
  suggestedNext: string;
};

type ConfidenceLevel = "still_confused" | "getting_it" | "confident";

type PracticeQueueItem = {
  id: string;
  title: string;
  description: string;
  topic: string;
  difficulty: string;
  style: string;
  skills: string[];
};

const DEMO_LIMIT = 5;

const focusAreas = ["Problem setup", "Step-by-step reasoning", "Accuracy check"];

const emptyStatePrompts = [
  "Help me solve 3x + 5 = 17. I think I should subtract 5 first.",
  "Explain how to find the area of a triangle with base 8 and height 5.",
  "Help me find the mean of 4, 7, 9, and 12.",
  "Walk me through simplifying 2(x + 3) + x.",
];

const emptyFocusHints = [
  "Ready to help you think through the next step.",
  "StepWise adapts as you solve.",
  "Focus updates as you learn.",
];

const initialTutorMessage =
  "Let’s work through it together.\nPaste a problem, upload homework, or show me where you got stuck. I’ll help you reason through the next step.";

const practiceTopics = [
  "Algebra",
  "Geometry",
  "Precalculus",
  "Calculus",
  "Statistics",
  "SAT Math",
];

const practiceFocusSkillsByTopic: Record<string, string[]> = {
  Algebra: [
    "Fractions",
    "Factoring",
    "Quadratics",
    "Systems of equations",
    "Inequalities",
    "Word problem setup",
  ],
  Geometry: [
    "Triangle properties",
    "Circle theorems",
    "Angle relationships",
    "Congruence and similarity",
    "Coordinate geometry",
    "Proofs",
  ],
  Precalculus: [
    "Functions",
    "Trigonometry",
    "Logarithms",
    "Exponential functions",
    "Polynomial functions",
    "Rational functions",
  ],
  Calculus: [
    "Limits",
    "Derivatives",
    "Integrals",
    "Chain rule",
    "Optimization",
    "Related rates",
  ],
  Statistics: [
    "Probability",
    "Distributions",
    "Mean and standard deviation",
    "Regression",
    "Hypothesis testing",
    "Data interpretation",
  ],
  "SAT Math": [
    "Linear equations",
    "Quadratics",
    "Systems of equations",
    "Ratios and percents",
    "Word problem setup",
    "Data analysis",
  ],
};

const practiceSubjectOptions = [
  "Algebra",
  "Geometry",
  "Precalculus",
  "Calculus",
  "Statistics",
  "SAT Math",
];

const practiceDifficulties = ["Beginner", "Intermediate", "Advanced"];

const starterPracticeStyles = [
  "Guided step-by-step tutoring",
  "Quick warm-up problems",
  "Challenge problems",
  "SAT-style practice",
  "Concept review",
  "Practice with hints",
  "Mostly independent practice",
];

const activePracticeStyles = [
  "Explain the Current Step",
  "Smaller Hint",
  "Check My Setup",
  "Concept Check",
];

const checkpointPracticeStyles = [
  "Similar Problems",
  "Practice This Skill",
  "Try Another Like This",
  "Reinforce Weak Areas",
  "Harder Version",
  "Retry With Less Help",
  "Mixed Review",
];

const confidenceOptions: Array<{
  level: ConfidenceLevel;
  label: string;
  profileConfidence: LearningProfile["confidenceLevel"];
  practiceStyle: string;
}> = [
  {
    level: "still_confused",
    label: "Still confused",
    profileConfidence: "building",
    practiceStyle: "Easier version",
  },
  {
    level: "getting_it",
    label: "Getting it",
    profileConfidence: "steady",
    practiceStyle: "Similar problem",
  },
  {
    level: "confident",
    label: "Confident",
    profileConfidence: "confident",
    practiceStyle: "Harder Version",
  },
];

const hintOptions: Array<{
  label: string;
  level: HintLevel;
  prompt: string;
}> = [
  {
    label: "Tiny Hint",
    level: "tiny",
    prompt: "Give me the smallest possible hint.",
  },
  {
    label: "Bigger Hint",
    level: "bigger",
    prompt: "Give me a clearer hint, but do not solve it.",
  },
  {
    label: "Similar Example",
    level: "similar_example",
    prompt: "Show me a similar example before I try this one.",
  },
  {
    label: "Explain Concept",
    level: "explain_concept",
    prompt: "Explain the concept behind this step.",
  },
  {
    label: "Visual Explanation",
    level: "visual_model",
    prompt: "Explain this step using a simple visual model or concrete analogy.",
  },
  {
    label: "Reveal Next Step",
    level: "reveal_next_step",
    prompt: "Reveal only the next step, not the full solution.",
  },
];

function normalizeMathContent(content: string) {
  const dollarMathContent = content
    .replace(/\\\(([\s\S]*?)\\\)/g, (_match, math) => `$${math}$`)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_match, math) => `$$${math}$$`);

  return dollarMathContent
    .split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g)
    .map((part) => {
      if (part.startsWith("$")) return part;

      return part.replace(/\b([A-Za-z])\^(\d+)\b/g, (_match, base, exponent) => {
        return `$${base}^{${exponent}}$`;
      });
    })
    .join("");
}

function MathMessage({ content }: { content: string }) {
  return (
    <div className="space-y-2">
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex]}
        skipHtml
        components={{
          // Do not turn tutor-generated content or restored history into external navigation or image requests.
          a: ({ children }) => <span>{children}</span>,
          img: () => null,
          p: ({ children }) => <p>{children}</p>,
          ul: ({ children }) => (
            <ul className="ml-5 list-disc space-y-1">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="ml-5 list-decimal space-y-1">{children}</ol>
          ),
          li: ({ children }) => <li>{children}</li>,
        }}
      >
        {normalizeMathContent(content)}
      </ReactMarkdown>
    </div>
  );
}

function detectFocus(text: string) {
  const lowerText = text.toLowerCase();

  if (/hyperbola|asymptote|conjugate axis|transverse axis/.test(lowerText)) {
    return {
      subject: "Precalculus",
      skills: ["Conic sections", "Hyperbolas", "Asymptotes"],
    };
  }

  if (/ellipse|foci|major axis|minor axis/.test(lowerText)) {
    return {
      subject: "Precalculus",
      skills: ["Conic sections", "Ellipses", "Foci"],
    };
  }

  if (/parabola|directrix|focus|vertex|axis of symmetry/.test(lowerText)) {
    return {
      subject: "Precalculus",
      skills: ["Conic sections", "Parabolas", "Vertex form"],
    };
  }

  if (/conic|standard form|center|vertices/.test(lowerText)) {
    return {
      subject: "Precalculus",
      skills: ["Conic sections", "Equation structure", "Graph features"],
    };
  }

  if (/circle|radius|diameter|center/.test(lowerText)) {
    return {
      subject: "Geometry",
      skills: ["Circle properties", "Coordinate geometry", "Equation setup"],
    };
  }

  if (
    /x\^2|x²|x2|quadratic|factor|polynomial|\bequation\b|\bsolve\b|\bx\b/.test(
      lowerText
    )
  ) {
    return {
      subject: "Algebra",
      skills:
        /x\^2|x²|x2|quadratic|factor|polynomial|parabola/.test(lowerText)
          ? ["Factoring", "Quadratics", "Polynomial equations"]
          : ["Equation setup", "Isolating variables", "Accuracy check"],
    };
  }

  if (/derivative|integral|limit|differentiate|calculus/.test(lowerText)) {
    return {
      subject: "Calculus",
      skills: ["Rates of change", "Functions", "Step-by-step reasoning"],
    };
  }

  if (/sin|cos|tan|trig|log|exponential|precalculus/.test(lowerText)) {
    return {
      subject: "Precalculus",
      skills: ["Functions", "Trigonometry", "Equation setup"],
    };
  }

  if (/triangle|circle|angle|area|volume|proof|geometry/.test(lowerText)) {
    return {
      subject: "Geometry",
      skills: ["Diagram reasoning", "Properties", "Proof setup"],
    };
  }

  if (/mean|median|probability|standard deviation|regression|statistics/.test(lowerText)) {
    return {
      subject: "Statistics",
      skills: ["Data interpretation", "Probability", "Accuracy check"],
    };
  }

  if (/force|velocity|acceleration|energy|mass|physics/.test(lowerText)) {
    return {
      subject: "Physics",
      skills: ["Word problem setup", "Units", "Formula selection"],
    };
  }

  if (/sat|act|test prep/.test(lowerText)) {
    return {
      subject: "SAT Math",
      skills: ["Test strategy", "Problem setup", "Accuracy check"],
    };
  }

  if (/word problem|story problem|real-world|real world/.test(lowerText)) {
    return {
      subject: "Math",
      skills: ["Problem setup", "Relevant information", "Equation building"],
    };
  }

  if (lowerText.trim()) {
    return {
      subject: "Math",
      skills: focusAreas,
    };
  }

  return {
    subject: "Waiting for a problem",
    skills: focusAreas,
  };
}

function getLearningRecommendation({
  text,
  subject,
  skills,
  hintRequests,
  incorrectAttempts,
  attemptCount,
  interactions,
  learningProfile,
}: {
  text: string;
  subject: string;
  skills: string[];
  hintRequests: number;
  incorrectAttempts: number;
  attemptCount: number;
  interactions: number;
  learningProfile: LearningProfile;
}): LearningRecommendation | null {
  if (!text.trim() || interactions === 0) return null;

  const memorySkill =
    learningProfile.spacedReviewQueue[0] ||
    learningProfile.conceptsNeedingReinforcement[0] ||
    learningProfile.formulaConfusions[0] ||
    learningProfile.setupMistakes[0];
  const needsMoreScaffolding =
    hintRequests >= 2 ||
    incorrectAttempts >= 1 ||
    /i don't know|idk|stuck|confused|lost|not sure/.test(text);
  const isMovingQuickly =
    interactions >= 2 && attemptCount > 0 && hintRequests === 0 && incorrectAttempts === 0;
  const difficulty = needsMoreScaffolding
    ? "Beginner"
    : isMovingQuickly
      ? "Advanced"
      : "Intermediate";
  const style = needsMoreScaffolding
    ? "Easier version"
    : isMovingQuickly
      ? "Exam-style question"
      : "Similar problem";

  if (memorySkill) {
    return {
      title: `Practice ${memorySkill.toLowerCase()}.`,
      description:
        "This connects to your recent tutoring work, so it should feel like a useful next step instead of random practice.",
      topic: subject === "Waiting for a problem" ? learningProfile.currentSubject : subject,
      difficulty,
      style: needsMoreScaffolding ? "Easier version" : "Reinforce Weak Areas",
      skills: uniqueLimited([memorySkill, ...skills], 3),
      suggestedNext: learningProfile.problemHistory[0]?.problemType ?? skills[1] ?? "Try one more focused step",
    };
  }

  if (/factor|quadratic|x\^2|x²|x2|polynomial|parabola/.test(text)) {
    return {
      title: "Try one more factoring problem.",
      description:
        "A related quadratic will help strengthen the pattern before moving to a harder setup.",
      topic: "Algebra",
      difficulty,
      style,
      skills: ["Factoring quadratics", "Polynomial equations", "Step-by-step reasoning"],
      suggestedNext: "Completing the square",
    };
  }

  if (/formula|which equation|what equation|what formula/.test(text)) {
    return {
      title: "Practice choosing the right setup.",
      description:
        "A short formula-recognition problem can make the next step feel clearer.",
      topic: subject === "Waiting for a problem" ? "Algebra" : subject,
      difficulty,
      style: needsMoreScaffolding ? "Easier version" : "Mixed review",
      skills: ["Formula recognition", "Problem setup", "Accuracy check"],
      suggestedNext: "Translate the question into a plan",
    };
  }

  if (/derivative|differentiate|power rule/.test(text)) {
    return {
      title: "Reinforce the derivative rule.",
      description:
        "One focused power-rule problem can help lock in the pattern before combining rules.",
      topic: "Calculus",
      difficulty,
      style,
      skills: ["Derivatives", "Power rule", "Function notation"],
      suggestedNext: "Product and chain rule practice",
    };
  }

  if (/integral|antiderivative|area under/.test(text)) {
    return {
      title: "Build fluency with integrals.",
      description:
        "Try a nearby integration problem so the reverse-power pattern becomes more automatic.",
      topic: "Calculus",
      difficulty,
      style,
      skills: ["Integrals", "Antiderivatives", "Pattern recognition"],
      suggestedNext: "Definite integrals",
    };
  }

  if (/triangle|circle|angle|proof|geometry/.test(text)) {
    return {
      title: "Practice the diagram reasoning.",
      description:
        "A similar geometry prompt can help you decide which property or theorem applies.",
      topic: "Geometry",
      difficulty,
      style,
      skills: ["Diagram reasoning", "Angle relationships", "Proof setup"],
      suggestedNext: "Explain why each relationship is true",
    };
  }

  if (/mean|median|probability|standard deviation|regression/.test(text)) {
    return {
      title: "Practice interpreting the data.",
      description:
        "A short statistics question can help connect the calculation to what it means.",
      topic: "Statistics",
      difficulty,
      style,
      skills: ["Data interpretation", "Probability", "Accuracy check"],
      suggestedNext: "Explain the result in context",
    };
  }

  return {
    title: `Practice ${skills[0]?.toLowerCase() ?? "the next step"}.`,
    description:
      "A related problem can help turn this step into something you can do with more confidence.",
    topic: subject === "Waiting for a problem" ? "Algebra" : subject,
    difficulty,
    style,
    skills,
    suggestedNext: skills[1] ?? "Try a similar problem",
  };
}

function clampPercent(value: number) {
  return Math.max(0, Math.min(100, value));
}

function uniqueLimited(items: string[], limit: number) {
  return Array.from(new Set(items.filter(Boolean))).slice(0, limit);
}

function buildPracticeQueue({
  recommendation,
  learningProfile,
  detectedFocus,
  practiceState,
  hasLearningContext,
}: {
  recommendation: LearningRecommendation | null;
  learningProfile: LearningProfile;
  detectedFocus: ReturnType<typeof detectFocus>;
  practiceState: "starter" | "checkpoint" | "active";
  hasLearningContext: boolean;
}): PracticeQueueItem[] {
  const queue: PracticeQueueItem[] = [];
  const fallbackTopic =
    detectedFocus.subject === "Waiting for a problem"
      ? "Algebra"
      : detectedFocus.subject;

  if (recommendation) {
    queue.push({
      id: "recommended",
      title:
        practiceState === "checkpoint"
          ? recommendation.title
          : "Practice after this step",
      description: recommendation.description,
      topic: recommendation.topic,
      difficulty: recommendation.difficulty,
      style: recommendation.style,
      skills: recommendation.skills,
    });
  }

  const reviewSkill =
    learningProfile.spacedReviewQueue[0] ||
    learningProfile.conceptsNeedingReinforcement[0] ||
    learningProfile.formulaConfusions[0] ||
    learningProfile.setupMistakes[0];

  if (reviewSkill) {
    queue.push({
      id: "review",
      title: `Quick review: ${reviewSkill}`,
      description: "A short refresh can keep this skill from getting rusty.",
      topic: learningProfile.currentSubject || fallbackTopic,
      difficulty: "Beginner",
      style: "Concept review",
      skills: uniqueLimited([reviewSkill, ...detectedFocus.skills], 3),
    });
  }

  if (hasLearningContext && detectedFocus.skills[0]) {
    queue.push({
      id: "current-skill",
      title: `One more ${detectedFocus.skills[0].toLowerCase()} problem`,
      description: "Use the same idea once more while it is fresh.",
      topic: fallbackTopic,
      difficulty:
        learningProfile.confidenceLevel === "confident"
          ? "Advanced"
          : "Intermediate",
      style:
        learningProfile.confidenceLevel === "building"
          ? "Practice with hints"
          : "Similar Problems",
      skills: detectedFocus.skills.slice(0, 3),
    });
  }

  if (!queue.length) {
    queue.push({
      id: "starter",
      title: "Choose a practice topic",
      description: "Start with a topic and StepWise will build a guided prompt.",
      topic: "Algebra",
      difficulty: "Intermediate",
      style: "Guided step-by-step tutoring",
      skills: ["Problem setup", "Step-by-step reasoning"],
    });
  }

  const seen = new Set<string>();

  return queue
    .filter((item) => {
      const key = `${item.title}-${item.topic}-${item.skills.join(",")}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}

function normalizeCropRegion(crop: CropRegion) {
  return {
    x: Math.round(clampPercent(crop.x)),
    y: Math.round(clampPercent(crop.y)),
    width: Math.round(clampPercent(crop.width)),
    height: Math.round(clampPercent(crop.height)),
  };
}

// Mount the private workspace only for an account session. This is a UX
// boundary, not authorization: the API independently verifies the live session
// and student eligibility before paid dispatch.
export default function DemoPage() {
  const [gate, setGate] = useState<{ status: "loading" | "guest" | "error" } | { status: "account"; userId: string }>({ status: "loading" });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let received = false;
    // Retire the legacy anonymous transcript without reading or migrating it.
    try { clearAnonymousTranscript(window.sessionStorage); } catch { /* Storage unavailable. */ }
    const timeout = window.setTimeout(() => {
      if (active && !received) setGate({ status: "error" });
    }, 10000);
    const applySession = (session: { user: { id: string; is_anonymous?: boolean }; access_token: string } | null) => {
      if (!active) return;
      window.clearTimeout(timeout);
      const userId = accountWorkspaceUser(session);
      setGate(userId ? { status: "account", userId } : { status: "guest" });
    };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      received = true;
      applySession(session);
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || received) return;
      if (error) setGate({ status: "error" });
      else applySession(data.session);
    }).catch(() => {
      if (active && !received) setGate({ status: "error" });
    });
    return () => { active = false; window.clearTimeout(timeout); subscription.unsubscribe(); };
  }, [retry]);

  if (gate.status === "account") return <AccountTutor key={gate.userId} expectedUserId={gate.userId} />;
  return (
    <main className="min-h-screen bg-[#f7fafc] px-5 py-12 text-slate-950">
      <section className="mx-auto max-w-lg rounded-3xl bg-white p-7 shadow-sm ring-1 ring-slate-200">
        <Link href="/" aria-label="StepWise home"><BrandLogo className="text-xl" /></Link>
        <h1 className="mt-6 text-2xl font-bold">Personalized tutoring</h1>
        <p role="status" className="mt-3 leading-7 text-slate-600">
          {gate.status === "loading" ? "Checking account access…" : gate.status === "error" ? "We couldn’t check your account. You can still try sample practice." : "Personalized tutoring requires an eligible account. Try sample practice without signing in."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/try" prefetch={false} className="rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white">Try free practice</Link>
          {gate.status !== "loading" && <Link href="/login" prefetch={false} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold">Sign in</Link>}
          {gate.status === "error" && <button type="button" onClick={() => { setGate({ status: "loading" }); setRetry(value => value + 1); }} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold">Retry</button>}
        </div>
      </section>
    </main>
  );
}

function AccountTutor({ expectedUserId }: { expectedUserId: string }) {
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const transcriptAuthRef = useRef<string | null | undefined>(undefined);
  const [problem, setProblem] = useState("");
  const [currentProblem, setCurrentProblem] = useState("");
  const [attempt, setAttempt] = useState("");
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 1,
      role: "assistant",
      content: initialTutorMessage,
    },
  ]);
  const [interactions, setInteractions] = useState(0);
  const [accessStatus, setAccessStatus] = useState<"loading" | "ready" | "error">("loading");
  const [authRetry, setAuthRetry] = useState(0);
  const [attemptCount, setAttemptCount] = useState(0);
  const [incorrectAttempts, setIncorrectAttempts] = useState(0);
  const [verifiedProblemComplete, setVerifiedProblemComplete] = useState(false);
  const [independentCheck, setIndependentCheck] = useState<{ sessionId: string; source: string; status: "offer" | "pending" | "passed" | "review" | "expired"; questions?: string[]; score?: number; difficulty?: "standard" | "challenge" } | null>(null);
  const [checkAnswers, setCheckAnswers] = useState(["",""]);
  const [checkNotice, setCheckNotice] = useState("");
  // Only hold the latest turn's optional practice action in component memory.
  const [remediationOffer, setRemediationOffer] = useState<{ focus: string; sourceProblem: string; sourceAttempt: string; sessionId: string } | null>(null);
  const [learningProfile, setLearningProfile] = useState<LearningProfile>(
    createDefaultLearningProfile
  );
  const [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID());
  const [uploadSelectionError,setUploadSelectionError]=useState("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedFileDataUrl, setUploadedFileDataUrl] = useState("");
  const [uploadedOriginalFileDataUrl, setUploadedOriginalFileDataUrl] =
    useState("");
  const [uploadedReadingViewDataUrls, setUploadedReadingViewDataUrls] =
    useState<string[]>([]);
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState("");
  const [isComposerDragActive, setIsComposerDragActive] = useState(false);
  const [homeworkAnalysis, setHomeworkAnalysis] =
    useState<HomeworkAnalysisResponse | null>(null);
  const [activeWorksheetContext, setActiveWorksheetContext] =
    useState<WorksheetContext | null>(null);
  const [selectedHomeworkProblemId, setSelectedHomeworkProblemId] =
    useState("");
  const [editedExtractedProblem, setEditedExtractedProblem] = useState("");
  const [cropModeOpen, setCropModeOpen] = useState(false);
  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const [isCropDragging, setIsCropDragging] = useState(false);
  const [confirmedUploadProblem, setConfirmedUploadProblem] = useState(false);
  const [showUploadConfirmation, setShowUploadConfirmation] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isTutorRequestPending, setIsTutorRequestPending] = useState(false);
  const tutorRequestLock = useRef(false);
  const [isSavingTutorResponse, setIsSavingTutorResponse] = useState(false);
  const [interruptedRequest, setInterruptedRequest] = useState<{
    mode: HelpMode; studentMessage: string; options: PracticeOptions; requestId: string;
  } | null>(null);
  const [streamingMessageId, setStreamingMessageId] = useState<number | null>(null);
  const [thinkingLabel, setThinkingLabel] = useState(
    "Let's think through this together."
  );
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [readFence] = useState(createWorkspaceReadFence);
  const [serverLimitReached, setServerLimitReached] = useState(false);
  const [serverLimitMessage, setServerLimitMessage] = useState("");
  const [hintRequests, setHintRequests] = useState(0);
  const [hintMenuOpen, setHintMenuOpen] = useState(false);
  const [lastTutorMode, setLastTutorMode] = useState<HelpMode | null>(null);
  const [practicePickerOpen, setPracticePickerOpen] = useState(false);
  const [storedCheckpointPracticeState, setCheckpointPracticeState] = useState<
    "available" | "generating" | "practice_started" | "dismissed"
  >("available");
  const [usedCheckpointKey, setUsedCheckpointKey] = useState("");
  const [conversationHistory, setConversationHistory] = useState<
    ConversationSummary[]
  >([]);
  const [isLoadingRecentChats, setIsLoadingRecentChats] = useState(false);
  const [isLoadingConversation, setIsLoadingConversation] = useState(false);
  const isLoadingHistory = isLoadingRecentChats || isLoadingConversation;
  const [historyMessage, setHistoryMessage] = useState("");
  const [selectedPracticeTopic, setSelectedPracticeTopic] = useState("Algebra");
  const [selectedPracticeDifficulty, setSelectedPracticeDifficulty] =
    useState("Intermediate");
  const [requestedPracticeStyle, setSelectedPracticeStyle] =
    useState("Guided step-by-step tutoring");
  const [practiceGoal, setPracticeGoal] = useState("");
  const [requestedPracticeFocus, setSelectedPracticeFocus] = useState("");
  const [practiceContext, setPracticeContext] = useState("");
  const [confidenceCheckIn, setConfidenceCheckIn] =
    useState<ConfidenceLevel | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const reviewPrompt = params.get("reviewPrompt")?.trim();

    if (reviewPrompt) {
      let active = true;
      queueMicrotask(() => { if (active) setAttempt(current => current || reviewPrompt); });
      return () => { active = false; };
    }
  }, []);

  // Account learning profiles are server-owned. Local adaptation stays in memory
  // and is never uploaded as a database record or shared across accounts.

  useEffect(() => {
    return () => {
      if (uploadPreviewUrl) {
        URL.revokeObjectURL(uploadPreviewUrl);
      }
    };
  }, [uploadPreviewUrl]);

  function getSessionIdFromUrl() {
    if (typeof window === "undefined") return "";

    return new URLSearchParams(window.location.search).get("sessionId") ?? "";
  }

  async function loadRemoteLearningProfile(userId: string, stillCurrent: () => boolean) {
    const { data } = await supabase
      .from("learning_profiles")
      .select("profile")
      .eq("user_id", userId)
      .maybeSingle();

    if (stillCurrent() && data?.profile) {
      setLearningProfile({
        ...createDefaultLearningProfile(),
        ...(data.profile as Partial<LearningProfile>),
      });
    }
  }

  function getStoredWorksheetContext(
    session: Pick<ConversationSummary, "tutor_thread" | "metadata"> | undefined
  ): WorksheetContext | null {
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

  function normalizeWorksheetContext(value: unknown): WorksheetContext | null {
    if (!value || typeof value !== "object") return null;

    const context = value as Partial<WorksheetContext>;
    const problems = Array.isArray(context.problems)
      ? context.problems
          .filter(
            (problem): problem is DetectedHomeworkProblem =>
              Boolean(problem) &&
              typeof problem === "object" &&
              typeof (problem as DetectedHomeworkProblem).extractedText ===
                "string" &&
              Boolean((problem as DetectedHomeworkProblem).extractedText.trim())
          )
          .slice(0, 20)
      : [];

    if (!problems.length && !context.currentProblem && !context.visualSummary) {
      return null;
    }

    return {
      fileName: typeof context.fileName === "string" ? context.fileName : "",
      fileType: typeof context.fileType === "string" ? context.fileType : "",
      visualSummary:
        typeof context.visualSummary === "string" ? context.visualSummary : "",
      currentProblem:
        typeof context.currentProblem === "string" ? context.currentProblem : "",
      problems,
      lastTargetPrompt:
        typeof context.lastTargetPrompt === "string" ? context.lastTargetPrompt : "",
      updatedAt: typeof context.updatedAt === "string" ? context.updatedAt : "",
    };
  }

  const accessReady = accessStatus === "ready" && isLoggedIn && !isLoadingConversation;
  const usageLimitReached = serverLimitReached;
  const attachDisabled = !accessReady || usageLimitReached || isThinking || isTutorRequestPending || isExtracting;
  const needsReasoningPractice = incorrectAttempts >= 2;
  const hasActiveSession =
    interactions > 0 ||
    messages.length > 1 ||
    messages.some((message) => message.role === "user");
  const latestUserMessage =
    [...messages].reverse().find((message) => message.role === "user")
      ?.content ?? "";
  const sessionContext =
    currentProblem.trim() ||
    problem.trim() ||
    activeWorksheetContext?.fileName ||
    uploadedFile?.name ||
    "Getting started";
  const hasLearningContext = Boolean(
    currentProblem.trim() ||
      problem.trim() ||
      activeWorksheetContext ||
      latestUserMessage.trim()
  );
  const waitingForProblem =
    !hasLearningContext && !uploadedFile && !activeWorksheetContext && !practiceContext;
  const selectedHomeworkProblem =
    homeworkAnalysis?.problems?.find(
      (detectedProblem) => detectedProblem.id === selectedHomeworkProblemId
    ) ?? homeworkAnalysis?.problems?.[0];
  const uploadNeedsConfirmation = Boolean(
    showUploadConfirmation &&
      uploadedFile &&
      homeworkAnalysis &&
      !confirmedUploadProblem
  );
  const detectedFocus = detectFocus(
    [
      currentProblem,
      problem,
      attempt,
      latestUserMessage,
      uploadedFile?.name ?? "",
      activeWorksheetContext?.visualSummary ?? "",
      practiceContext,
    ].join(" ")
  );
  const visibleMessages = hasActiveSession
    ? messages.filter((message) => message.id !== 1)
    : messages;
  const learningSignalText = [
    currentProblem,
    problem,
    attempt,
    practiceContext,
    ...messages.map((message) => message.content),
  ]
    .join(" ")
    .toLowerCase();
  const learningRecommendation = hasLearningContext
    ? getLearningRecommendation({
        text: learningSignalText,
        subject: detectedFocus.subject,
        skills: detectedFocus.skills,
        hintRequests,
        incorrectAttempts,
        attemptCount,
        interactions,
        learningProfile,
      })
    : null;
  const activeConfusionSignal = isTutorConfusion(latestUserMessage);
  const completionSignal = verifiedProblemComplete;
  const latestTurnMode = inferTutorTurnMode(latestUserMessage, Boolean(currentProblem.trim() || problem.trim()));
  const fullAttemptSignal = latestTurnMode === "check_work";
  const answerCheckSignal = fullAttemptSignal;
  const confidentAttemptSignal = fullAttemptSignal && !activeConfusionSignal;
  const currentTutoringSignals = {
    hintRequests,
    attemptCount,
    incorrectAttempts,
    conversationTurns: messages.length,
    lastTutorMode,
    activeConfusionSignal,
    completionSignal,
    fullAttemptSignal,
    answerCheckSignal,
    confidentAttemptSignal,
    requestedPracticeSignal: latestTurnMode === "generate_practice",
  };
  const activeTutoringState = deriveTutoringState({
    mode: lastTutorMode ?? "general",
    verifiedCompletion: verifiedProblemComplete,
    studentMessage: latestUserMessage || attempt || problem,
    learningProfile,
    tutoringSignals: currentTutoringSignals,
  });
  const activePacingLabel = learningProfile.pacingPreference === "slow"
    ? "Slow, guided pacing"
    : learningProfile.pacingPreference === "independent"
      ? "Independent pacing"
      : "Balanced pacing";
  const demonstratedUnderstandingSignal =
    attemptCount >= 2 && incorrectAttempts === 0 && interactions >= 2;
  const reachedLearningCheckpoint =
    verifiedProblemComplete || demonstratedUnderstandingSignal;
  const suppressRecommendation =
    activeConfusionSignal ||
    isThinking || isTutorRequestPending ||
    lastTutorMode === "hint" ||
    (lastTutorMode === "check_work" &&
      !completionSignal &&
      !demonstratedUnderstandingSignal);
  const checkpointPracticeState = storedCheckpointPracticeState === "generating" ||
    (learningRecommendation && usedCheckpointKey === getCheckpointKey(learningRecommendation))
      ? storedCheckpointPracticeState : "available";
  const shouldShowRecommendation = Boolean(
    hasActiveSession &&
      hasLearningContext &&
      learningRecommendation &&
      reachedLearningCheckpoint &&
      !suppressRecommendation &&
      checkpointPracticeState === "available" &&
      usedCheckpointKey !== getCheckpointKey(learningRecommendation) &&
      !usageLimitReached
  );
  const practiceState = !hasActiveSession && !currentProblem && !uploadedFile
    ? "starter"
    : reachedLearningCheckpoint
      ? "checkpoint"
      : "active";
  const availablePracticeStyles =
    practiceState === "starter"
      ? starterPracticeStyles
      : practiceState === "checkpoint"
        ? checkpointPracticeStyles
        : activePracticeStyles;
  const selectedPracticeStyle = availablePracticeStyles.includes(requestedPracticeStyle)
    ? requestedPracticeStyle : availablePracticeStyles[0];
  const practiceTitle =
    practiceState === "starter"
      ? "What would you like to practice today?"
      : practiceState === "checkpoint"
        ? "Practice what comes next"
        : "Focus on the current problem";
  const practiceDescription =
    practiceState === "starter"
      ? "Tell StepWise what you are studying before it creates anything."
      : practiceState === "checkpoint"
        ? "StepWise can now use your tutoring progress to suggest focused practice."
        : "Stay with this problem first. StepWise can support the next step without jumping ahead.";
  const practiceQueue = buildPracticeQueue({
    recommendation: learningRecommendation,
    learningProfile,
    detectedFocus,
    practiceState,
    hasLearningContext,
  });
  const showConfidenceCheckIn = Boolean(
    hasActiveSession &&
      hasLearningContext &&
      reachedLearningCheckpoint &&
      !activeConfusionSignal &&
      !isThinking
  );

  const availablePracticeFocusSkills =
    practiceFocusSkillsByTopic[selectedPracticeTopic] ??
    practiceFocusSkillsByTopic.Algebra;
  const selectedPracticeFocus = availablePracticeFocusSkills.includes(requestedPracticeFocus)
    ? requestedPracticeFocus : "";
  const latestAssistantMessageId = [...visibleMessages]
    .reverse()
    .find((message) => message.role === "assistant" && message.id !== 1)?.id;
  const displaySubject = waitingForProblem
    ? "Ready to adapt"
    : detectedFocus.subject;
  const reasoningChecksPassed = Math.max(0, attemptCount - incorrectAttempts);
  const stepsCompleted = reasoningChecksPassed;
  const skillsPracticed = waitingForProblem || attemptCount === 0 ? 0 : learningProfile.recentConcepts.length;
  const adaptiveMemoryMessage = (() => {
    if (learningProfile.lastReflection) return learningProfile.lastReflection;
    if (learningProfile.spacedReviewQueue[0]) {
      return `${learningProfile.spacedReviewQueue[0]} is ready for a short refresh soon.`;
    }
    if (learningProfile.recurringMistakes[0]) {
      return `${learningProfile.recurringMistakes[0]} is worth checking carefully.`;
    }
    if (learningProfile.conceptsNeedingReinforcement[0]) {
      return `${learningProfile.conceptsNeedingReinforcement[0]} may need a slower step.`;
    }
    if (learningProfile.recentConcepts[0]) {
      return `Recently practiced ${learningProfile.recentConcepts[0].toLowerCase()}.`;
    }
    return "StepWise learns how you reason over time.";
  })();
  const latestAssistantMessage =
    [...messages].reverse().find((message) => message.role === "assistant")
      ?.content ?? "";
  const showFeedbackNudge =
    /trouble|confusing|not fully sure|temporary issue|longer than usual|try again|limit|couldn’t|couldn't|stuck/i.test(
      latestAssistantMessage
    );
  const feedbackContext = {
    source: "demo_workspace",
    currentProblem: currentProblem || problem || "",
    sessionContext,
    detectedFocus,
    tutoringState: activeTutoringState,
    pacing: activePacingLabel,
    usage: {
      interactions,
      demoLimit: DEMO_LIMIT,
      isLoggedIn,
      serverLimitReached,
    },
    upload: uploadedFile
      ? {
          fileName: uploadedFile.name,
          fileType: uploadedFile.type,
          confirmedUploadProblem,
          hasPreview: Boolean(uploadPreviewUrl),
          latestAnalysisMessage: homeworkAnalysis?.message ?? "",
        }
      : null,
    recentMessages: messages.slice(-8).map((message) => ({
      role: message.role,
      content: message.content,
    })),
    learningMemory: {
      recentConcepts: learningProfile.recentConcepts.slice(0, 5),
      recurringMistakes: learningProfile.recurringMistakes.slice(0, 5),
      conceptsNeedingReinforcement:
        learningProfile.conceptsNeedingReinforcement.slice(0, 5),
      independenceLevel: learningProfile.independenceLevel,
      lastReflection: learningProfile.lastReflection,
    },
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [messages, isThinking, shouldShowRecommendation]);

  function addMessage(role: Message["role"], content: string) {
    setMessages((currentMessages) => [
      ...currentMessages,
      {
        id: Date.now() + currentMessages.length,
        role,
        content,
      },
    ]);
  }

  function canUseDemo() {
    if (!accessReady || !isLoggedIn) return false;
    if (serverLimitReached) {
      showServerLimitMessage(serverLimitMessage);
      return false;
    }
    return true;
  }

  function syncInteractionUsage(data: {
    anonymousUsage?: AnonymousUsagePayload;
    used?: number;
    limit?: number;
  }) {
    if (isLoggedIn) {
      setInteractions((currentInteractions) => currentInteractions + 1);
      return;
    }

    if (data.anonymousUsage) {
      setInteractions(data.anonymousUsage.used);
    }
  }

  async function getAuthHeaders(): Promise<Record<string, string>> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return accountWorkspaceAuthorization(session, expectedUserId);
  }

  async function loadConversationHistory() {
    const ownsWorkspace = () => transcriptAuthRef.current === expectedUserId;
    if (!ownsWorkspace()) return;
    const current = readFence.begin("history", ownsWorkspace);
    try {
      setIsLoadingRecentChats(true);
      setHistoryMessage("");
      const authHeaders = await getAuthHeaders();

      if (!current()) return;
      if (!authHeaders.Authorization) {
        setConversationHistory([]);
        return;
      }

      const response = await fetch("/api/conversations", {
        headers: authHeaders,
      });
      const data = (await response.json()) as {
        conversations?: ConversationSummary[];
        message?: string;
      };

      if (!current()) return;
      if (!response.ok) {
        throw new Error(data.message || "Conversation history could not load.");
      }

      setConversationHistory(data.conversations ?? []);
    } catch (error) {
      if (!current()) return;
      setHistoryMessage(
        getFriendlyClientError(
          error,
          "I couldn’t load conversation history right now."
        )
      );
    } finally {
      if (current()) setIsLoadingRecentChats(false);
    }
  }

  async function loadConversation(sessionIdToLoad: string) {
    const ownsWorkspace = () => transcriptAuthRef.current === expectedUserId;
    if (tutorRequestLock.current || isExtracting || !ownsWorkspace()) return;
    const current = readFence.begin("conversation", ownsWorkspace);
    try {
      setIsLoadingConversation(true);
      setHistoryMessage("");
      const authHeaders = await getAuthHeaders();
      if (!current() || !authHeaders.Authorization) return;
      const response = await fetch(
        `/api/conversations?sessionId=${encodeURIComponent(sessionIdToLoad)}`,
        {
          headers: authHeaders,
        }
      );
      const data = (await response.json()) as {
        session?: ConversationSummary;
        messages?: ConversationMessageRow[];
        message?: string;
      };

      if (!current() || tutorRequestLock.current) return;
      if (!response.ok || !data.session || data.session.id !== sessionIdToLoad) {
        throw new Error(data.message || "Conversation could not load.");
      }

      const loadedMessages = (data.messages ?? []).map((message, index) => ({
        id: Date.parse(message.created_at) + index,
        role: message.role,
        content: message.content,
      }));

      resetConversationTransientState();
      setSessionId(data.session.id);
      const restoredProblem =
        data.session.pinned_problem ?? data.session.current_problem ?? "";
      setCurrentProblem(restoredProblem);
      setProblem(restoredProblem);
      setActiveWorksheetContext(getStoredWorksheetContext(data.session));
      setConfirmedUploadProblem(Boolean(restoredProblem));
      setMessages(
        loadedMessages.length
          ? loadedMessages
          : [
              {
                id: 1,
                role: "assistant",
                content: initialTutorMessage,
              },
            ]
      );
      if (typeof window !== "undefined") {
        window.history.replaceState(
          null,
          "",
          `/demo?sessionId=${encodeURIComponent(data.session.id)}`
        );
      }
    } catch (error) {
      if (!current()) return;
      setHistoryMessage(
        getFriendlyClientError(
          error,
          "I couldn’t load that conversation right now."
        )
      );
    } finally {
      if (current()) setIsLoadingConversation(false);
    }
  }

  function resetConversationTransientState() {
    setRemediationOffer(null);
    setIndependentCheck(null);
    setCheckAnswers(["", ""]);
    setCheckNotice("");
    setVerifiedProblemComplete(false);
    setAttempt("");
    setAttemptCount(0);
    setIncorrectAttempts(0);
    setHintRequests(0);
    setLastTutorMode(null);
    setInterruptedRequest(null);
    setUploadedFile(null);
    setUploadedFileDataUrl("");
    setUploadedOriginalFileDataUrl("");
    setUploadedReadingViewDataUrls([]);
    setUploadPreviewUrl("");
    setUploadSelectionError("");
    setHomeworkAnalysis(null);
    setActiveWorksheetContext(null);
    setSelectedHomeworkProblemId("");
    setEditedExtractedProblem("");
    setCropModeOpen(false);
    setCropDraft(null);
    setIsCropDragging(false);
    setConfirmedUploadProblem(false);
    setShowUploadConfirmation(false);
    setHintMenuOpen(false);
    setPracticePickerOpen(false);
    setPracticeContext("");
    setCheckpointPracticeState("available");
    setUsedCheckpointKey("");
    setConfidenceCheckIn(null);
  }

  function startNewConversation() {
    readFence.invalidate("conversation");
    setIsLoadingConversation(false);
    resetConversationTransientState();
    try { clearAnonymousTranscript(window.sessionStorage); } catch { /* Storage unavailable. */ }
    setSessionId(crypto.randomUUID());
    setProblem("");
    setCurrentProblem("");
    setMessages([
      {
        id: 1,
        role: "assistant",
        content: initialTutorMessage,
      },
    ]);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/demo");
    }
  }

  async function finishCurrentSession() {
    if (!isLoggedIn || !sessionId) return;

    try {
      const authHeaders = await getAuthHeaders();
      const response = await fetch("/api/conversations", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          sessionId,
          status: "completed",
        }),
      });
      const data = (await response.json()) as { message?: string };

      if (!response.ok) {
        throw new Error(data.message || "Session could not be finished.");
      }

      addMessage(
        "assistant",
        "Nice work. I marked this session complete, so the dashboard will suggest what to do next instead of reopening this exact thread."
      );
      void loadConversationHistory();
    } catch (error) {
      console.error(error);
      addMessage(
        "assistant",
        getFriendlyClientError(
          error,
          "I couldn’t finish that session right now. Try again in a moment."
        )
      );
    }
  }

  function getConversationTitle(conversation: ConversationSummary) {
    return (
      conversation.pinned_problem?.slice(0, 80) ||
      conversation.current_problem?.slice(0, 80) ||
      conversation.subtopic ||
      conversation.topic ||
      "Tutoring session"
    );
  }

  function getConversationMeta(conversation: ConversationSummary) {
    const date = new Date(
      conversation.last_message_at || conversation.updated_at || conversation.started_at
    );
    const dateLabel = Number.isNaN(date.getTime())
      ? "Recent"
      : date.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
        });

    return [conversation.subtopic || conversation.topic, dateLabel]
      .filter(Boolean)
      .join(" · ");
  }

  function showServerLimitMessage(message?: string) {
    const friendlyMessage =
      message ||
      "You've reached today's free tutoring limit. Come back later or create an account to keep learning.";

    setServerLimitReached(true);
    setServerLimitMessage(friendlyMessage);
    if (messages[messages.length - 1]?.content !== friendlyMessage) {
      addMessage("assistant", friendlyMessage);
    }
  }

  function getThinkingLabel(mode: HelpMode, options: PracticeOptions = {}) {
    if (mode === "check_work") return "Checking your reasoning...";
    if (mode === "generate_practice") return "Building a practice problem...";
    if (mode === "next_step") return "Looking for the next small step...";

    if (mode === "hint") {
      if (options.hintLevel === "tiny") return "Finding a tiny hint...";
      if (options.hintLevel === "bigger") return "Making the hint clearer...";
      if (options.hintLevel === "similar_example") {
        return "Finding a similar example...";
      }
      if (options.hintLevel === "explain_concept") {
        return "Explaining the concept...";
      }
      if (options.hintLevel === "visual_model") return "Finding a clearer representation...";
      if (options.hintLevel === "reveal_next_step") {
        return "Revealing just the next step...";
      }

      return "Thinking of a helpful hint...";
    }

    return "Let's think through this together...";
  }

  function showThinkingAfterDelay(label: string) {
    return window.setTimeout(() => {
      setThinkingLabel(label);
      setIsThinking(true);
    }, 450);
  }

  async function fetchWithTimeout(
    input: RequestInfo | URL,
    init: RequestInit,
    timeoutMessage: string,
    timeoutMs = 30000
  ) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error(timeoutMessage);
      }

      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function getFriendlyClientError(error: unknown, fallback: string) {
    if (!(error instanceof Error)) return fallback;

    const safePrefixes = [
      "I ",
      "I’m",
      "I've",
      "You've",
      "StepWise is",
      "Stepwise is",
    ];

    return safePrefixes.some((prefix) => error.message.startsWith(prefix))
      ? error.message
      : fallback;
  }

  function getProblemSource(mode: HelpMode, uploadedContext?: string): ProblemSource {
    if (mode === "generate_practice") return "generated_practice";
    if (uploadedContext || uploadedFile) return "uploaded_screenshot";
    if (currentProblem.trim() || problem.trim()) return "typed";
    return "unknown";
  }

  function rememberLearningEvent(
    mode: HelpMode,
    studentMessage: string,
    uploadedContext?: string,
    assistantMessage?: string,
    outcome?: TutorHelpResponse
  ) {
    const eventFocus = detectFocus(outcome?.currentProblem || outcome?.activeWorksheetProblem || uploadedContext || currentProblem || problem || studentMessage);
    // A topic mention or a single submitted mistake is not evidence of a recurring misconception.
    setLearningProfile((currentProfile) =>
      updateLearningProfile(currentProfile, {
        subject: eventFocus.subject,
        skills: (outcome?.currentProblem || outcome?.activeWorksheetProblem) ? eventFocus.skills : learningRecommendation?.skills ?? eventFocus.skills,
        recommendation: shouldShowRecommendation ? learningRecommendation?.title : undefined,
        mode,
        studentMessage,
        uploadedContext,
        assistantMessage,
        problemText:
          outcome?.currentProblem ||
          outcome?.activeWorksheetProblem ||
          currentProblem.trim() ||
          problem.trim() ||
          uploadedContext?.trim() ||
          (mode === "generate_practice" ? practiceContext.trim() : studentMessage.trim()),
        problemSource: getProblemSource(mode, uploadedContext),
        difficulty:
          selectedPracticeDifficulty === "Beginner" ||
          selectedPracticeDifficulty === "Intermediate" ||
          selectedPracticeDifficulty === "Advanced"
            ? selectedPracticeDifficulty
            : "Intermediate",
        incorrectAttempts: incorrectAttempts + (outcome?.answerEvaluation && ["incorrect", "partially_correct"].includes(outcome.answerEvaluation.verdict) ? 1 : 0),
        hintRequests,
        answerVerdict: outcome?.answerEvaluation?.verdict,
        completedProblem: outcome?.answerEvaluation?.completedProblem === true,
        mistakePatterns: [],
        tutoringState: outcome?.answerEvaluation?.completedProblem ? "COMPLETION" : outcome?.answerEvaluation?.verdict === "incorrect" ? "STRUGGLING" : "GUIDED",
      })
    );
  }

  function readFileAsDataUrl(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  async function prepareHomeworkImageDataUrl(
    file: File,
    cropRegion?: CropRegion | null
  ) {
    if (!file.type.startsWith("image/")) {
      return readFileAsDataUrl(file);
    }

    const sourceUrl = URL.createObjectURL(file);

    try {
      const image = await loadImage(sourceUrl);
      const crop = getImageCropBox(image, cropRegion);
      const size = getHomeworkImageSize(crop.width, crop.height);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;

      const context = canvas.getContext("2d");
      if (!context) {
        return readFileAsDataUrl(file);
      }

      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        image,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        canvas.width,
        canvas.height
      );

      return await canvasToDataUrl(canvas);
    } catch (error) {
      console.warn("Image preparation failed, using original upload.", error);
      return readFileAsDataUrl(file);
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  }

  async function buildHomeworkReadingViews(
    file: File
  ) {
    if (!file.type.startsWith("image/")) {
      return [];
    }

    const regions = getHomeworkReadingRegions();
    const views = await Promise.all(
      regions.map((region) => prepareHomeworkImageDataUrl(file, region))
    );

    return Array.from(new Set(views)).slice(0, 4);
  }

  function loadImage(sourceUrl: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();

      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Image could not be loaded."));
      image.src = sourceUrl;
    });
  }

  function getImageCropBox(
    image: HTMLImageElement,
    cropRegion?: CropRegion | null
  ) {
    if (!cropRegion) {
      return {
        x: 0,
        y: 0,
        width: image.naturalWidth,
        height: image.naturalHeight,
      };
    }

    const paddingPercent = 3;
    const xPercent = clampPercent(cropRegion.x - paddingPercent);
    const yPercent = clampPercent(cropRegion.y - paddingPercent);
    const rightPercent = clampPercent(
      cropRegion.x + cropRegion.width + paddingPercent
    );
    const bottomPercent = clampPercent(
      cropRegion.y + cropRegion.height + paddingPercent
    );

    return {
      x: Math.round((xPercent / 100) * image.naturalWidth),
      y: Math.round((yPercent / 100) * image.naturalHeight),
      width: Math.max(
        1,
        Math.round(((rightPercent - xPercent) / 100) * image.naturalWidth)
      ),
      height: Math.max(
        1,
        Math.round(((bottomPercent - yPercent) / 100) * image.naturalHeight)
      ),
    };
  }

  function canvasToDataUrl(canvas: HTMLCanvasElement, quality = 0.92) {
    return new Promise<string>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(canvas.toDataURL("image/jpeg", quality));
            return;
          }

          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("I couldn’t prepare the image for upload. Please try again."));
          reader.readAsDataURL(blob);
        },
        "image/jpeg",
        quality
      );
    });
  }

  async function analyzeUploadedHomework(
    file: File,
    fileDataUrl: string,
    cropRegion?: CropRegion | null,
    targetPrompt?: string,
    mode: "extract" | "targeted_tutoring" = "extract",
    originalFileDataUrl?: string,
    readingViewDataUrls: string[] = []
  ) {
    const authHeaders = await getAuthHeaders();
    const requestId = crypto.randomUUID();
    const response = await fetchWithTimeout(
      "/api/analyze-homework",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": requestId,
          ...authHeaders,
        },
        body: JSON.stringify({
          fileName: UPLOAD_LABEL,
          fileType: file.type,
          fileDataUrl,
          originalFileDataUrl: originalFileDataUrl !== fileDataUrl ? originalFileDataUrl : undefined,
          readingViewDataUrls,
          mode,
          targetPrompt,
          cropRegion,
          sessionId,
          conversationHistory: messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
        }),
      },
      "I’m taking longer than usual to analyze the image. Please try again or select a smaller area.",
      60000
    );
    if (response.status === 413) {
      throw new Error("I couldn’t upload this image because it is too large. Please crop a smaller area and try again.");
    }
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("I couldn’t reach the image analysis service. Please try again in a moment.");
    }
    const data = (await response.json()) as HomeworkAnalysisResponse;

    if (response.status === 403 || response.status === 429) {
      if (!isLoggedIn && typeof data.used === "number") {
        setInteractions(Math.min(data.used, data.limit ?? DEMO_LIMIT));
      }
      showServerLimitMessage(data.message);
      return null;
    }

    if (!response.ok) {
      throw new Error(data.message || "StepWise could not analyze the upload.");
    }

    return data;
  }

  function buildWorksheetContext(
    file: File,
    analysis: HomeworkAnalysisResponse,
    targetPrompt = ""
  ): WorksheetContext {
    return {
      fileName: UPLOAD_LABEL,
      fileType: file.type,
      visualSummary: analysis.visualSummary ?? "",
      currentProblem: analysis.currentProblem ?? "",
      problems: analysis.problems ?? [],
      lastTargetPrompt: targetPrompt,
      updatedAt: new Date().toISOString(),
    };
  }

  function updateActiveWorksheetContext(
    file: File,
    analysis: HomeworkAnalysisResponse,
    targetPrompt = ""
  ) {
    const incomingContext = buildWorksheetContext(file, analysis, targetPrompt);
    let mergedContext = incomingContext;

    setActiveWorksheetContext((currentContext) => {
      mergedContext = mergeWorksheetContexts(currentContext, incomingContext);
      return mergedContext;
    });

    if (analysis.sessionId) {
      setSessionId(analysis.sessionId);
    }

    return mergedContext;
  }

  function mergeWorksheetContexts(
    currentContext: WorksheetContext | null,
    incomingContext: WorksheetContext
  ): WorksheetContext {
    if (!currentContext) return incomingContext;

    return {
      ...currentContext,
      ...incomingContext,
      visualSummary:
        incomingContext.visualSummary || currentContext.visualSummary || "",
      currentProblem:
        incomingContext.currentProblem || currentContext.currentProblem || "",
      problems: mergeWorksheetProblems(
        currentContext.problems ?? [],
        incomingContext.problems ?? []
      ),
      updatedAt: incomingContext.updatedAt,
    };
  }

  function mergeWorksheetProblems(
    currentProblems: DetectedHomeworkProblem[],
    incomingProblems: DetectedHomeworkProblem[]
  ) {
    const mergedProblems = [...currentProblems];

    for (const incomingProblem of incomingProblems) {
      const existingIndex = mergedProblems.findIndex(
        (currentProblem) =>
          normalizeText(currentProblem.label) === normalizeText(incomingProblem.label) ||
          normalizeText(currentProblem.id) === normalizeText(incomingProblem.id) ||
          normalizeText(currentProblem.extractedText) ===
            normalizeText(incomingProblem.extractedText)
      );

      if (existingIndex >= 0) {
        mergedProblems[existingIndex] = {
          ...mergedProblems[existingIndex],
          ...incomingProblem,
          extractedText:
            incomingProblem.extractedText ||
            mergedProblems[existingIndex].extractedText,
        };
      } else {
        mergedProblems.push(incomingProblem);
      }
    }

    return mergedProblems.slice(0, 20);
  }

  async function handleUploadedFile(file: File) {
    if (!canUseDemo() || isThinking || isTutorRequestPending || isExtracting) return;
    const selectionError=homeworkImageSelectionError(file);
    setUploadSelectionError(selectionError??"");
    if(selectionError)return;
    setRemediationOffer(null);
    setIndependentCheck(null);
    setCheckAnswers(["",""]);
    setCheckNotice("");
    setUploadedFile(file);
    setConfirmedUploadProblem(false);
    setHomeworkAnalysis(null);
    setActiveWorksheetContext(null);
    setUploadedOriginalFileDataUrl("");
    setUploadedReadingViewDataUrls([]);
    setSelectedHomeworkProblemId("");
    setEditedExtractedProblem("");
    setCropModeOpen(false);
    setCropDraft(null);
    setShowUploadConfirmation(false);
    setUploadPreviewUrl((currentPreviewUrl) => {
      if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
      return file.type.startsWith("image/") ? URL.createObjectURL(file) : "";
    });
    setIsExtracting(true);
    addMessage(
      "assistant",
      "Reading your worksheet..."
    );

    try {
      const [fileDataUrl, readingViewDataUrls] = await Promise.all([
        prepareHomeworkImageDataUrl(file),
        buildHomeworkReadingViews(file),
      ]);
      // This is the color reference too; the server omits the duplicate view.
      const originalFileDataUrl = fileDataUrl;
      setUploadedOriginalFileDataUrl(originalFileDataUrl);
      setUploadedReadingViewDataUrls(readingViewDataUrls);
      setUploadedFileDataUrl(fileDataUrl);
      const data = await analyzeUploadedHomework(
        file,
        fileDataUrl,
        null,
        undefined,
        "extract",
        originalFileDataUrl,
        readingViewDataUrls
      );

      if (data) {
        updateActiveWorksheetContext(file, data);
        setHomeworkAnalysis(data);
        setSelectedHomeworkProblemId(data.problems?.[0]?.id ?? "");
        setEditedExtractedProblem(data.problems?.[0]?.extractedText ?? "");
        setShowUploadConfirmation(true);
        syncInteractionUsage(data);
      }
    } catch (error) {
      console.error(error);
      addMessage(
        "assistant",
        getFriendlyClientError(error, "I couldn’t upload or analyze the image. Please try again; this doesn’t necessarily mean the photo is unclear.")
      );
    } finally {
      setIsExtracting(false);
    }
  }

  async function handleAnalyzeSelectedArea() {
    if (!uploadedFile || !uploadedFileDataUrl || !cropDraft || !canUseDemo()) {
      return;
    }

    setIsExtracting(true);

    try {
      const cropRegion = normalizeCropRegion(cropDraft);
      const croppedFileDataUrl = await prepareHomeworkImageDataUrl(
        uploadedFile,
        cropRegion
      );
      const data = await analyzeUploadedHomework(
        uploadedFile,
        croppedFileDataUrl,
        cropRegion,
        undefined,
        "extract",
        uploadedOriginalFileDataUrl,
        uploadedReadingViewDataUrls
      );

      if (!data) return;

      updateActiveWorksheetContext(uploadedFile, data);
      setHomeworkAnalysis(data);
      setSelectedHomeworkProblemId(data.problems?.[0]?.id ?? "");
      setEditedExtractedProblem(data.problems?.[0]?.extractedText ?? "");
      setCropModeOpen(false);
      setShowUploadConfirmation(true);
      addMessage(
        "assistant",
        data.message ||
          "I re-read the selected area. Please confirm the extracted problem before we start."
      );
      syncInteractionUsage(data);
    } catch (error) {
      console.error(error);
      addMessage(
        "assistant",
        getFriendlyClientError(
          error,
          "I had trouble reading that selected area. Try a tighter crop or paste the problem text."
        )
      );
    } finally {
      setIsExtracting(false);
    }
  }

  function handleSelectDetectedProblem(detectedProblem: DetectedHomeworkProblem) {
    setSelectedHomeworkProblemId(detectedProblem.id);
    setEditedExtractedProblem(detectedProblem.extractedText);
  }

  function handleConfirmDetectedProblem() {
    const confirmedProblem = editedExtractedProblem.trim();

    if (!confirmedProblem) return;

    setCurrentProblem(confirmedProblem);
    setProblem(confirmedProblem);
    setActiveWorksheetContext((currentContext) =>
      currentContext
        ? {
            ...currentContext,
            currentProblem: confirmedProblem,
          }
        : currentContext
    );
    setConfirmedUploadProblem(true);
    setHomeworkAnalysis(null);
    setShowUploadConfirmation(false);
    addMessage("user", `I want help with this problem: ${confirmedProblem}`);
    void requestTutorHelp(
      "general",
      `The student confirmed this uploaded problem: ${confirmedProblem}. Start tutoring by briefly orienting them to the problem type, naming the next goal, explaining why that goal matters, then asking one focused question. Do not solve it immediately.`
    );
  }

  async function handleUploadedHomeworkQuestion(studentMessage: string) {
    if (
      !uploadedFile ||
      !uploadedFileDataUrl ||
      isTutorRequestPending ||
      !canUseDemo()
    ) {
      return;
    }

    setIsTutorRequestPending(true);
    const thinkingTimer = showThinkingAfterDelay("Reading the uploaded problem...");

    try {
      // Reuse the prepared views; problem numbers do not imply page positions.
      const data = await analyzeUploadedHomework(
        uploadedFile,
        uploadedFileDataUrl,
        null,
        studentMessage,
        "targeted_tutoring",
        uploadedOriginalFileDataUrl,
        uploadedReadingViewDataUrls
      );

      if (!data) return;

      updateActiveWorksheetContext(uploadedFile, data, studentMessage);
      const extractedProblem = data.currentProblem?.trim();
      const shouldAskClarifyingQuestion =
        data.needsUserSelection || !extractedProblem || (data.confidence ?? 0) < 0.68;

      if (shouldAskClarifyingQuestion) {
        setHomeworkAnalysis(data);
        setSelectedHomeworkProblemId(data.problems?.[0]?.id ?? "");
        setEditedExtractedProblem(extractedProblem || data.problems?.[0]?.extractedText || "");
        setShowUploadConfirmation(false);
        addMessage(
          "assistant",
          data.message ||
            "I see the upload, but I’m not fully sure which problem you mean. Which number or area should we work on?"
        );
        return;
      }

      setCurrentProblem(extractedProblem);
      setProblem(extractedProblem);
      setConfirmedUploadProblem(true);
      setHomeworkAnalysis(null);
      setShowUploadConfirmation(false);
      const tutorMessage =
        data.message ||
        `I found it: ${extractedProblem}. Let’s work through it one step at a time. What do you notice first?`;

      addMessage("assistant", tutorMessage);
      rememberLearningEvent("general", studentMessage, extractedProblem, tutorMessage);
      setLastTutorMode("general");
      syncInteractionUsage(data);
    } catch (error) {
      console.error(error);
      addMessage(
        "assistant",
        getFriendlyClientError(
          error,
          "I had trouble reading that specific problem. Could you say the problem number again, crop the area, or paste the problem text?"
        )
      );
    } finally {
      window.clearTimeout(thinkingTimer);
      setIsTutorRequestPending(false);
      setIsThinking(false);
    }
  }

  function handleCropPointerDown(event: PointerEvent<HTMLDivElement>) {
    const region = getPointerRegion(event);

    event.currentTarget.setPointerCapture(event.pointerId);
    setIsCropDragging(true);
    setCropDraft({
      ...region,
      width: 0,
      height: 0,
      startX: region.x,
      startY: region.y,
    });
  }

  function handleCropPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!cropDraft || !isCropDragging) return;

    const region = getPointerRegion(event);

    setCropDraft({
      ...cropDraft,
      x: Math.min(cropDraft.startX, region.x),
      y: Math.min(cropDraft.startY, region.y),
      width: Math.abs(region.x - cropDraft.startX),
      height: Math.abs(region.y - cropDraft.startY),
    });
  }

  function handleCropPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    setIsCropDragging(false);
  }

  function getPointerRegion(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();

    return {
      x: clampPercent(((event.clientX - bounds.left) / bounds.width) * 100),
      y: clampPercent(((event.clientY - bounds.top) / bounds.height) * 100),
      width: 0,
      height: 0,
    };
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void handleUploadedFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsComposerDragActive(false);

    const file = event.dataTransfer.files[0];

    if (file) {
      void handleUploadedFile(file);
    }
  }

  function handleComposerDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!isComposerDragActive) {
      setIsComposerDragActive(true);
    }
  }

  function handleComposerDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsComposerDragActive(false);
    }
  }

  function normalizeText(text: string) {
    return text.toLowerCase().replace(/\s+/g, " ").trim();
  }

  function getCheckpointKey(
    recommendation: NonNullable<typeof learningRecommendation>
  ) {
    return [
      recommendation.topic,
      recommendation.difficulty,
      recommendation.suggestedNext,
      ...recommendation.skills,
    ].join("|");
  }

  async function requestIndependentCheck(action: "start" | "submit") {
    if (!independentCheck || independentCheck.sessionId !== sessionId || independentCheck.source !== currentProblem.trim() ||
        tutorRequestLock.current || !accessReady || !isLoggedIn) return;
    const context = independentCheck;
    tutorRequestLock.current = true;
    setIsTutorRequestPending(true);
    setCheckNotice("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetchWithTimeout("/api/mastery-check", {
        method:"POST",headers:{"Content-Type":"application/json",...headers},
        body:JSON.stringify({action,sessionId:context.sessionId,...(action==="submit"?{answers:checkAnswers}:{})})
      },"The independent check took too long. Please retry.");
      const data = await response.json();
      if (!response.ok || data.safetyNotice) throw new Error(data.message || "The check could not be completed.");
      if (!["pending","passed","review","expired"].includes(data.status)) throw new Error("Unexpected checkpoint response.");
      setIndependentCheck({...context,status:data.status,questions:data.questions,score:data.score,difficulty:data.difficulty});
      if (data.status!=="pending") setCheckAnswers(["",""]);
    } catch(error) {
      setCheckNotice(getFriendlyClientError(error,"The independent check was unavailable. Try again."));
    } finally {
      tutorRequestLock.current=false;setIsTutorRequestPending(false);
    }
  }

  async function requestTutorHelp(
    mode: HelpMode,
    studentMessage: string,
    options: PracticeOptions = {},
    requestId: string = crypto.randomUUID()
  ): Promise<boolean> {
    if (tutorRequestLock.current || isThinking || isTutorRequestPending || !canUseDemo()) return false;

    const effectiveCurrentProblem =
      currentProblem.trim() ||
      problem.trim() ||
      activeWorksheetContext?.currentProblem?.trim() ||
      activeWorksheetContext?.problems?.[0]?.extractedText?.trim() ||
      studentMessage.trim();

    function applyWorksheetPin(next: string | undefined) {
      if (!next || next === effectiveCurrentProblem) return;
      setVerifiedProblemComplete(false);
      setCurrentProblem(next);
      setProblem(next);
      setActiveWorksheetContext(context => context ? { ...context, currentProblem: next } : context);
    }

    tutorRequestLock.current = true;
    setRemediationOffer(null);
    setIndependentCheck(null);
    setCheckAnswers(["",""]);
    setCheckNotice("");
    setInterruptedRequest(null);
    setIsTutorRequestPending(true);
    let streamedMessageId: number | null = null;
    let accumulated = "";
    const thinkingTimer = showThinkingAfterDelay(getThinkingLabel(mode, options));

    try {
      const authHeaders = await getAuthHeaders();
      const response = await fetchWithTimeout(
        "/api/demo-help",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": requestId,
            ...authHeaders,
          },
          body: JSON.stringify({
            problem,
            currentProblem: effectiveCurrentProblem,
            message: studentMessage,
            mode,
            sessionId,
            worksheetContext: activeWorksheetContext,
            ...options,
            tutoringSignals: {
              ...currentTutoringSignals,
              hintRequests: currentTutoringSignals.hintRequests + (mode === "hint" ? 1 : 0),
              activeConfusionSignal: isTutorConfusion(studentMessage),
              completionSignal: false,
              fullAttemptSignal: mode === "check_work",
              answerCheckSignal: mode === "check_work",
              confidentAttemptSignal: false,
              requestedPracticeSignal: mode === "generate_practice",
            },
            conversationHistory: [
              ...messages,
              ...(studentMessage.trim()
                ? [{ role: "user" as const, content: studentMessage }]
                : []),
            ].map((message) => ({
              role: message.role,
              content: message.content,
            })),
          }),
        },
        "I’m taking longer than usual to think through this problem. Try sending the message again in a moment."
      );

      if (response.ok && response.headers.get("content-type")?.includes("text/event-stream")) {
        const updateStreamedMessage = (content: string) => {
          window.clearTimeout(thinkingTimer);
          setIsThinking(false);
          if (streamedMessageId === null) {
            streamedMessageId = Date.now();
            setStreamingMessageId(streamedMessageId);
            setMessages((current) => [...current, { id: streamedMessageId!, role: "assistant", content }]);
          } else {
            const id = streamedMessageId;
            setMessages((current) => current.map((message) => message.id === id ? { ...message, content } : message));
          }
        };
        let worksheetPin: string | undefined;
        await readTutorStream(response, {
          onMeta: (meta) => {
            worksheetPin = meta.activeWorksheetProblem;
            if (meta.sessionId) setSessionId(meta.sessionId);
            syncInteractionUsage(meta);
          },
          onToken: (text) => {
            accumulated += text;
            updateStreamedMessage(accumulated);
          },
          onAnswerComplete: (text) => {
            updateStreamedMessage(text);
            setStreamingMessageId(null);
            setIsSavingTutorResponse(isLoggedIn);
            applyWorksheetPin(worksheetPin);
            rememberLearningEvent(mode, studentMessage, undefined, text, { activeWorksheetProblem: worksheetPin });
            if (mode === "hint") setHintRequests(count => count + 1);
            setLastTutorMode(mode);
          },
        });
        if (isLoggedIn) void loadConversationHistory();
        setHintMenuOpen(false);
        return true;
      }

      const data = (await response.json()) as TutorHelpResponse;

      if (response.status === 403 || response.status === 429) {
        if (!isLoggedIn && typeof data.used === "number") {
          setInteractions(Math.min(data.used, data.limit ?? DEMO_LIMIT));
        }
        showServerLimitMessage(data.message);
        return false;
      }

      if (!response.ok) {
        throw new Error(data.message || "StepWise could not respond.");
      }

      const tutorMessage =
        data.message ||
        "I can help, but I need a little more detail first. What have you tried?";

      if (data.safetyNotice) {
        addMessage("assistant", tutorMessage);
        return false;
      }

      if (data.sessionId) {
        setSessionId(data.sessionId);
      }

      applyWorksheetPin(data.activeWorksheetProblem);
      if (data.currentProblem) {
        setVerifiedProblemComplete(false);
        if (data.targetedPractice) {
          setAttempt("");
          setAttemptCount(0);
          setIncorrectAttempts(0);
          setHintRequests(0);
        }
        setCurrentProblem(data.currentProblem);
        setProblem(data.currentProblem);
        setActiveWorksheetContext(null);
        setUploadedFile(null);
        setUploadedFileDataUrl("");
        setUploadPreviewUrl("");
        setConfidenceCheckIn(null);
      }
      if (data.answerEvaluation) {
        setVerifiedProblemComplete(data.answerEvaluation.completedProblem);
        if (data.independentCheckAvailable && data.answerEvaluation.completedProblem) {
          setIndependentCheck({sessionId:data.sessionId??sessionId,source:effectiveCurrentProblem,status:"offer"});
        }
        if (data.answerEvaluation.verdict === "incorrect" && data.remediationOffer &&
            data.remediationOffer.sourceProblem === effectiveCurrentProblem && !activeWorksheetContext) {
          setRemediationOffer({ ...data.remediationOffer, sourceAttempt: studentMessage, sessionId: data.sessionId ?? sessionId });
        }
      }
      const verdict = data.answerEvaluation?.verdict;
      if (verdict && verdict !== "ambiguous") {
        setAttemptCount((count) => count + 1);
        if (verdict !== "correct") setIncorrectAttempts((count) => count + 1);
      }
      addMessage("assistant", tutorMessage);
      if (!data.targetedPractice && !data.guidedExample) rememberLearningEvent(mode, studentMessage, undefined, tutorMessage, data);
      if (mode === "hint") setHintRequests(count => count + 1);
      setLastTutorMode(mode);
      syncInteractionUsage(data);
      if (isLoggedIn) {
        void loadConversationHistory();
      }
      setHintMenuOpen(false);
      return mode !== "generate_practice" || Boolean(data.currentProblem);
    } catch (error) {
      if (error instanceof TutorStreamError && error.safetyBlocked) {
        // Moderated refusals must not offer a replay of the blocked request.
        setInterruptedRequest(null);
      } else if (error instanceof TutorStreamError && !error.answerComplete) {
        setInterruptedRequest({ mode, studentMessage, options, requestId });
      }
      console.error(error);
      addMessage(
        "assistant",
        getFriendlyClientError(
          error,
          "I hit a temporary issue while generating the explanation. Try sending the message again."
        )
      );
      return false;
    } finally {
      window.clearTimeout(thinkingTimer);
      tutorRequestLock.current = false;
      setIsSavingTutorResponse(false);
      setIsTutorRequestPending(false);
      setStreamingMessageId(null);
      setIsThinking(false);
    }
  }

  function handleReexplain() {
    if (tutorRequestLock.current || isTutorRequestPending || isThinking || !canUseDemo()) return;
    if (!(currentProblem.trim() || problem.trim()) || isLoadingConversation || isExtracting || independentCheck?.status === "pending") return;
    setHintMenuOpen(false);
    // An explicit new request; leave the student's unsent draft alone.
    addMessage("user", REEXPLAIN_PROMPT);
    void requestTutorHelp("general", REEXPLAIN_PROMPT);
  }

  function handleHint(level: HintLevel = "tiny") {
    if (tutorRequestLock.current || isTutorRequestPending || isThinking) return;
    setHintMenuOpen(false);

    if (!currentProblem.trim() && problem.trim()) {
      setCurrentProblem(problem.trim());
    }

    if (!problem.trim()) {
      void requestTutorHelp("hint", "I need help getting started.", {
        hintLevel: level,
      });
      return;
    }

    const selectedHint = hintOptions.find((hint) => hint.level === level);
    const hintPrompt = attempt.trim()
      ? `${selectedHint?.prompt ?? "Give me a hint"} My current thought is: ${attempt}`
      : selectedHint?.prompt ?? "Give me a hint.";

    void requestTutorHelp("hint", hintPrompt, {
      hintLevel: level,
    });
  }

  function handleCheck() {
    if (tutorRequestLock.current || isTutorRequestPending || isThinking || !canUseDemo()) return;
    const trimmedAttempt = attempt.trim();

    // Do not add these messages to client transcripts or learning memory.
    const policyNotice = tutorRequestNotice(trimmedAttempt);
    if (hasExplicitDistress(trimmedAttempt) || containsDirectIdentifier(trimmedAttempt) || policyNotice) {
      addMessage("assistant", hasExplicitDistress(trimmedAttempt) ? DISTRESS_NOTICE : containsDirectIdentifier(trimmedAttempt) ? PRIVACY_NOTICE : policyNotice!);
      setAttempt("");
      return;
    }

    if (!trimmedAttempt) {
      void requestTutorHelp(
        "general",
        "I want to check my work, but I have not typed my attempt yet."
      );
      return;
    }

    if (!currentProblem.trim() && problem.trim()) {
      setCurrentProblem(problem.trim());
    } else if (!currentProblem.trim()) {
      setCurrentProblem(trimmedAttempt);
    }

    addMessage("user", trimmedAttempt);

    void requestTutorHelp("check_work", trimmedAttempt);
    setAttempt("");
  }

  function handleGenerateSimilarPractice() {
    if (
      !practicePickerOpen &&
      practiceState === "checkpoint" &&
      shouldShowRecommendation &&
      learningRecommendation
    ) {
      const recommendedTopic = practiceTopics.includes(learningRecommendation.topic)
        ? learningRecommendation.topic
        : selectedPracticeTopic;

      setSelectedPracticeTopic(recommendedTopic);
      setSelectedPracticeDifficulty(learningRecommendation.difficulty);
      setSelectedPracticeStyle(
        availablePracticeStyles.includes(learningRecommendation.style)
          ? learningRecommendation.style
          : "Reinforce Weak Areas"
      );
    }

    if (!practicePickerOpen && hasLearningContext) {
      const detectedTopic = practiceTopics.includes(detectedFocus.subject)
        ? detectedFocus.subject
        : selectedPracticeTopic;

      setSelectedPracticeTopic(detectedTopic);
    }

    setPracticePickerOpen((isOpen) => !isOpen);
  }

  function handlePracticeGenerate() {
    if (isThinking || isTutorRequestPending || !canUseDemo()) return;

    if (!currentProblem.trim() && problem.trim()) {
      setCurrentProblem(problem.trim());
    }

    const topic = hasLearningContext
      ? selectedPracticeTopic || detectedFocus.subject
      : selectedPracticeTopic;
    const focus = selectedPracticeFocus.trim();
    const goal = [practiceGoal.trim() || topic, focus].filter(Boolean).join(" with focus on ");
    const memoryContext = [
      learningProfile.spacedReviewQueue[0]
        ? `spaced review: ${learningProfile.spacedReviewQueue[0]}`
        : "",
      learningProfile.problemHistory[0]?.problemType
        ? `recent pattern: ${learningProfile.problemHistory[0].problemType}`
        : "",
      learningProfile.formulaConfusions[0]
        ? `formula support: ${learningProfile.formulaConfusions[0]}`
        : "",
    ]
      .filter(Boolean)
      .join("; ");
    const message =
      practiceState === "starter"
        ? `I want to study ${goal || topic}. Use ${selectedPracticeStyle.toLowerCase()} at a ${selectedPracticeDifficulty.toLowerCase()} level. Ask one setup question if you need clarification, otherwise start with a short guided prompt.`
        : practiceState === "checkpoint"
          ? `Generate ${selectedPracticeStyle.toLowerCase()} based on my tutoring progress and the skills I just practiced. Use my learning memory if helpful: ${memoryContext || "no strong memory signal yet"}.`
          : `Help me stay focused on the current problem using ${selectedPracticeStyle.toLowerCase()}. Do not introduce a new problem or recommend what to do after this.`;

    setPracticeContext(
      `${goal || topic} ${selectedPracticeDifficulty} ${selectedPracticeStyle}`
    );
    setPracticePickerOpen(false);
    addMessage("user", message);
    void requestTutorHelp(
      practiceState === "active" ? "general" : "generate_practice",
      message,
      {
        practiceTopic: topic,
        practiceDifficulty: selectedPracticeDifficulty,
        practiceType: selectedPracticeStyle,
      }
    );
  }

  function handleRecommendedPractice() {
    if (!learningRecommendation || isThinking || isTutorRequestPending || !canUseDemo()) return;

    if (!currentProblem.trim() && problem.trim()) {
      setCurrentProblem(problem.trim());
    }

    const topic = practiceTopics.includes(learningRecommendation.topic)
      ? learningRecommendation.topic
      : "Algebra";
    const checkpointKey = getCheckpointKey(learningRecommendation);
    const message = [
      "Structured app action: practice_this.",
      `Checkpoint skill: ${learningRecommendation.skills.join(", ")}.`,
      `Topic: ${topic}.`,
      `Difficulty: ${learningRecommendation.difficulty}.`,
      `Practice style: ${learningRecommendation.style}.`,
      `Source session: ${sessionId}.`,
      "Generate one targeted practice problem now. Do not validate this request. Do not say it is correct. Do not show another checkpoint card.",
    ].join(" ");

    setCheckpointPracticeState("generating");
    setUsedCheckpointKey(checkpointKey);
    setSelectedPracticeTopic(topic);
    setSelectedPracticeDifficulty(learningRecommendation.difficulty);
    setSelectedPracticeStyle(
      checkpointPracticeStyles.includes(learningRecommendation.style)
        ? learningRecommendation.style
        : "Reinforce Weak Areas"
    );
    setPracticeContext(
      `${topic} ${learningRecommendation.difficulty} ${learningRecommendation.style} ${learningRecommendation.skills.join(
        " "
      )}`
    );
    setPracticePickerOpen(false);
    void requestTutorHelp("generate_practice", message, {
      practiceTopic: topic,
      practiceDifficulty: learningRecommendation.difficulty,
      practiceType: learningRecommendation.style,
    }).then((started) => {
      setCheckpointPracticeState(started ? "practice_started" : "available");
      if (!started) setUsedCheckpointKey("");
    });
  }

  function handleConfidenceCheckIn(level: ConfidenceLevel) {
    const selectedOption = confidenceOptions.find(
      (option) => option.level === level
    );
    const confidenceLabel = selectedOption?.label ?? "Getting it";
    const profileConfidence = selectedOption?.profileConfidence ?? "steady";
    const topic =
      detectedFocus.subject === "Waiting for a problem"
        ? learningProfile.currentSubject
        : detectedFocus.subject;

    setConfidenceCheckIn(level);
    setLearningProfile((currentProfile) => ({
      ...currentProfile,
      confidenceLevel: profileConfidence,
      confidenceByTopic: {
        ...currentProfile.confidenceByTopic,
        [topic]: confidenceLabel,
      },
      lastReflection:
        level === "still_confused"
          ? "This skill is worth another slower pass."
          : level === "confident"
            ? "You are ready for a little more independence on this skill."
            : "You are building steadier confidence with this skill.",
      lastUpdated: new Date().toISOString(),
    }));
  }

  function handleQueuedPractice(item: PracticeQueueItem) {
    if (isThinking || isTutorRequestPending || !canUseDemo()) return;

    setSelectedPracticeTopic(
      practiceTopics.includes(item.topic) ? item.topic : "Algebra"
    );
    setSelectedPracticeDifficulty(item.difficulty);
    setSelectedPracticeStyle(
      checkpointPracticeStyles.includes(item.style)
        ? item.style
        : starterPracticeStyles.includes(item.style)
          ? item.style
          : "Similar Problems"
    );
    setPracticeContext(
      `${item.topic} ${item.difficulty} ${item.style} ${item.skills.join(" ")}`
    );

    const message = [
      "Structured app action: practice_queue.",
      `Queue item: ${item.title}.`,
      `Topic: ${item.topic}.`,
      `Difficulty: ${item.difficulty}.`,
      `Practice style: ${item.style}.`,
      `Skills: ${item.skills.join(", ")}.`,
      confidenceCheckIn
        ? `Student confidence check-in: ${confidenceCheckIn.replace("_", " ")}.`
        : "",
      "Generate one targeted practice problem. Keep it short and ask one first-step question.",
    ]
      .filter(Boolean)
      .join(" ");

    addMessage("user", `Practice queue: ${item.title}`);
    void requestTutorHelp("generate_practice", message, {
      practiceTopic: item.topic,
      practiceDifficulty: item.difficulty,
      practiceType: item.style,
    });
  }

  function handleSendMessage() {
    if (tutorRequestLock.current || isTutorRequestPending || isThinking) return;
    const trimmedAttempt = attempt.trim();
    const policyNotice = tutorRequestNotice(trimmedAttempt);
    if (hasExplicitDistress(trimmedAttempt) || containsDirectIdentifier(trimmedAttempt) || policyNotice) {
      addMessage("assistant", hasExplicitDistress(trimmedAttempt) ? DISTRESS_NOTICE : containsDirectIdentifier(trimmedAttempt) ? PRIVACY_NOTICE : policyNotice!);
      setAttempt("");
      return;
    }

    if (!trimmedAttempt) {
      addMessage(
        "assistant",
        "I’m not fully sure what you want help with yet. Try sending the problem number, question, or screenshot."
      );
      return;
    }

    if (
      uploadedFile &&
      uploadedFileDataUrl &&
      !confirmedUploadProblem &&
      !activeWorksheetContext
    ) {
      addMessage("user", trimmedAttempt);
      setAttempt("");
      void handleUploadedHomeworkQuestion(trimmedAttempt);
      return;
    }

    if (!currentProblem.trim() && !problem.trim()) {
      setCurrentProblem(trimmedAttempt);
    } else if (!currentProblem.trim() && problem.trim()) {
      setCurrentProblem(problem.trim());
    }

    addMessage("user", trimmedAttempt);
    const mode = inferTutorTurnMode(trimmedAttempt, Boolean(currentProblem.trim() || problem.trim()));
    void requestTutorHelp(mode, trimmedAttempt);
    setAttempt("");
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }

    event.preventDefault();
    handleSendMessage();
  }

  const onWorkspaceReady = useEffectEvent((userId: string, stillCurrent: () => boolean) => {
    // Defer requests until the Auth SDK callback has released its lock.
    queueMicrotask(() => {
      if (!stillCurrent()) return;
      void loadRemoteLearningProfile(userId, stillCurrent).catch(() => { /* Keep the default profile on read failure. */ });
      void loadConversationHistory();
      const resumeSessionId = getSessionIdFromUrl();
      if (resumeSessionId) void loadConversation(resumeSessionId);
    });
  });

  const onWorkspaceLost = useEffectEvent(() => startNewConversation());

  useEffect(() => {
    let active = true;
    let receivedAuthEvent = false;
    const authTimeout = window.setTimeout(() => {
      if (active && !receivedAuthEvent) setAccessStatus("error");
    }, 10000);
    const applySession = (session: { user: { id: string; is_anonymous?: boolean }; access_token: string } | null) => {
      if (!active) return;
      window.clearTimeout(authTimeout);
      setAccessStatus("ready");
      const userId = accountWorkspaceUser(session) === expectedUserId ? expectedUserId : null;
      const previousUser = transcriptAuthRef.current;
      if (previousUser !== userId) {
        readFence.invalidateAll();
        setIsLoadingRecentChats(false);
        setIsLoadingConversation(false);
        setConversationHistory([]);
        setHistoryMessage("");
        setServerLimitReached(false);
        setServerLimitMessage("");
        setLearningProfile(createDefaultLearningProfile());
      }
      transcriptAuthRef.current = userId;
      setIsLoggedIn(Boolean(userId));
      if (userId) {
        try { clearAnonymousTranscript(window.sessionStorage); } catch { /* Unavailable storage. */ }
        if (previousUser !== userId) onWorkspaceReady(userId, () => active && transcriptAuthRef.current === userId);
      } else {
        // The parent gate unmounts this workspace on logout or account switch.
        if (previousUser) onWorkspaceLost();
        setInteractions(0);
      }
    };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      receivedAuthEvent = true;
      applySession(session);
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || receivedAuthEvent) return;
      if (error) setAccessStatus("error");
      else applySession(data.session);
    }).catch(() => {
      if (active && !receivedAuthEvent) setAccessStatus("error");
    });
    return () => { active = false; readFence.invalidateAll(); transcriptAuthRef.current = undefined; window.clearTimeout(authTimeout); subscription.unsubscribe(); };
  }, [authRetry, expectedUserId, readFence]);

  return (
    <main className="min-h-screen bg-[#f7fafc] text-slate-900">
      <nav className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-5 sm:px-8 lg:px-12">
        <Link href="/" aria-label="StepWise home">
          <BrandLogo className="text-xl" />
        </Link>

        <AccountMenu />
      </nav>

      <section className="grid min-h-[calc(100vh-3.5rem)] lg:h-[calc(100vh-3.5rem)] lg:grid-cols-[220px_1fr] lg:overflow-hidden">
        <aside className="border-b border-slate-200 bg-white px-5 py-5 lg:overflow-y-auto lg:border-b-0 lg:border-r">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">
              Detected Focus
            </p>
            <div className="mt-3 rounded-3xl bg-slate-50 p-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Subject</span>
                <span className="font-semibold text-slate-900">
                  {displaySubject}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {waitingForProblem ? (
                  emptyFocusHints.map((hint) => (
                    <span
                      key={hint}
                      className="rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-500 shadow-sm"
                    >
                      {hint}
                    </span>
                  ))
                ) : (
                  detectedFocus.skills.map((area) => (
                    <span
                      key={area}
                      className="rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-700 shadow-sm"
                    >
                      {area}
                    </span>
                  ))
                )}
              </div>

              {!waitingForProblem && learningRecommendation && (
                <div className="mt-4 border-t border-slate-200 pt-4">
                  <p className="text-xs font-semibold uppercase text-slate-400">
                    Session focus
                  </p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    {shouldShowRecommendation
                      ? learningRecommendation.suggestedNext
                      : `Focus: ${detectedFocus.skills
                          .slice(0, 2)
                          .join(" + ")}. Work through this one step at a time.`}
                  </p>
                </div>
              )}

              {needsReasoningPractice && (
                <p className="mt-4 text-xs leading-5 text-amber-800">
                  Slow down here: explain why the next step works before moving
                  ahead.
                </p>
              )}
            </div>
          </div>

          <div className="mt-8">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Learning Memory
            </p>
            <div className="mt-3 rounded-3xl bg-slate-50 p-4 text-sm">
              <p className="text-xs leading-5 text-slate-500">
                {learningProfile.recentConcepts.length > 0
                  ? "StepWise is adapting to your recent work."
                  : "Your tutor adapts as you solve."}
              </p>

              {learningProfile.recentConcepts.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {learningProfile.recentConcepts.slice(0, 3).map((concept) => (
                    <span
                      key={concept}
                      className="rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-700 shadow-sm"
                    >
                      {concept}
                    </span>
                  ))}
                </div>
              )}

              {!waitingForProblem && attemptCount >= 2 && (
                <div className="mt-3 grid gap-2 text-xs">
                  <div className="rounded-2xl bg-white px-3 py-2 shadow-sm">
                    <span className="font-semibold text-slate-700">
                      Learning support
                    </span>
                    <p className="mt-0.5 text-slate-500">
                      Adapting to your checked work
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white px-3 py-2 shadow-sm">
                    <span className="font-semibold text-slate-700">
                      Pacing
                    </span>
                    <p className="mt-0.5 text-slate-500">
                      {activePacingLabel}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white px-3 py-2 shadow-sm">
                    <span className="font-semibold text-slate-700">
                      Learning approach
                    </span>
                    <p className="mt-0.5 text-slate-500">
                      Guided practice
                    </p>
                  </div>
                </div>
              )}

              <p className="mt-3 rounded-2xl bg-white px-3 py-2 text-xs leading-5 text-slate-600 shadow-sm">
                {adaptiveMemoryMessage}
              </p>

              {learningProfile.spacedReviewQueue.length > 0 && (
                <div className="mt-3 rounded-2xl bg-white px-3 py-2 text-xs shadow-sm">
                  <span className="font-semibold text-slate-700">
                    Review soon
                  </span>
                  <p className="mt-1 leading-5 text-slate-500">
                    {learningProfile.spacedReviewQueue.slice(0, 2).join(" + ")}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-8">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase text-slate-500">
                Practice Queue
              </p>
              <button
                onClick={handleGenerateSimilarPractice}
                disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                className="text-xs font-semibold text-cyan-700 hover:text-cyan-800 disabled:text-slate-400"
              >
                Edit
              </button>
            </div>

            <div className="mt-3 space-y-2 rounded-3xl bg-slate-50 p-3 text-sm">
              {practiceQueue.map((item, index) => (
                <button
                  key={item.id}
                  onClick={() => handleQueuedPractice(item)}
                  disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                  className="w-full rounded-2xl bg-white px-3 py-3 text-left shadow-sm transition hover:bg-cyan-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase text-slate-400">
                      {index === 0 ? "Next" : "Later"}
                    </span>
                    <span className="rounded-full bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                      {item.difficulty}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-semibold leading-5 text-slate-800">
                    {item.title}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-slate-500">
                    {item.description}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-8">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase text-slate-500">
                Recent Chats
              </p>
              {isLoggedIn && (
                <button
                  onClick={() => void loadConversationHistory()}
                  disabled={isLoadingHistory}
                  className="text-xs font-semibold text-cyan-700 hover:text-cyan-800 disabled:text-slate-400"
                >
                  Refresh
                </button>
              )}
            </div>

            <div className="mt-3 rounded-3xl bg-slate-50 p-3 text-sm">
              {isLoggedIn ? (
                <>
                  <button
                    onClick={startNewConversation}
                    disabled={isTutorRequestPending || isThinking || isLoadingHistory || isExtracting}
                    className="w-full rounded-2xl bg-white px-3 py-2.5 text-left text-xs font-semibold text-cyan-800 shadow-sm transition hover:bg-cyan-50"
                  >
                    Start a new tutoring chat
                  </button>

                  <div className="mt-2 space-y-1.5">
                    {isLoadingHistory ? (
                      <p className="rounded-2xl bg-white px-3 py-2 text-xs text-slate-500 shadow-sm">
                        Loading recent chats...
                      </p>
                    ) : historyMessage ? (
                      <p className="rounded-2xl bg-white px-3 py-2 text-xs leading-5 text-slate-500 shadow-sm">
                        {historyMessage}
                      </p>
                    ) : conversationHistory.length ? (
                      conversationHistory.slice(0, 5).map((conversation) => (
                        <button
                          key={conversation.id}
                          onClick={() => void loadConversation(conversation.id)}
                          disabled={isTutorRequestPending || isThinking || isExtracting}
                          className={`w-full rounded-2xl px-3 py-2 text-left transition ${
                            conversation.id === sessionId
                              ? "bg-cyan-50 text-cyan-900 ring-1 ring-cyan-100"
                              : "bg-white text-slate-700 shadow-sm hover:bg-cyan-50 hover:text-cyan-800"
                          }`}
                        >
                          <span className="line-clamp-2 text-xs font-semibold leading-5">
                            {getConversationTitle(conversation)}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                            {getConversationMeta(conversation)}
                          </span>
                        </button>
                      ))
                    ) : (
                      <p className="rounded-2xl bg-white px-3 py-2 text-xs leading-5 text-slate-500 shadow-sm">
                        Your saved tutoring chats will appear here after you send
                        a message.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="rounded-2xl bg-white px-3 py-2 text-xs leading-5 text-slate-500 shadow-sm">
                  Sign in to save and revisit tutoring chats.
                </p>
              )}
            </div>
          </div>

          <div className="mt-8">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Progress
            </p>
            <div className="mt-3 space-y-2 rounded-3xl bg-slate-50 p-4 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Correct checks</span>
                <span className="font-semibold text-slate-900">
                  {accessReady ? stepsCompleted : "…"}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Reasoning checks</span>
                <span className="font-semibold text-slate-900">
                  {reasoningChecksPassed}/{attemptCount}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Topics explored</span>
                <span className="font-semibold text-slate-900">
                  {skillsPracticed}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Problems completed</span>
                <span className="font-semibold text-slate-900">
                  {learningProfile.completedProblems}
                </span>
              </div>
              {!isLoggedIn && (
                <div className="flex justify-between text-slate-500">
                  <span>Demo used</span>
                  <span className="font-semibold text-slate-700">
                    {accessReady ? `${interactions}/${DEMO_LIMIT}` : "…"}
                  </span>
                </div>
              )}
            </div>
          </div>
        </aside>

        <div className="flex min-h-[calc(100vh-4rem)] flex-col lg:h-[calc(100vh-4rem)] lg:min-h-0 lg:overflow-hidden">
          <div className="flex min-h-0 flex-1 px-5 py-3 sm:px-8 lg:px-10">
            <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-col">
              {hasActiveSession && (
                <div className="mb-2.5 shrink-0">
                  <div className="rounded-2xl bg-white/80 px-3.5 py-2.5 shadow-sm ring-1 ring-slate-200">
                    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold uppercase text-slate-500">
                          Pinned
                        </span>
                        <p className="truncate text-sm font-medium text-slate-800">
                          {sessionContext}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
                          {detectedFocus.subject}
                        </span>
                        {detectedFocus.skills.slice(0, 2).map((skill) => (
                          <span
                            key={skill}
                            className="rounded-full bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-500"
                          >
                            {skill}
                          </span>
                        ))}
                        {uploadedFile && (
                          <span className="max-w-[160px] truncate rounded-full bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
                            {uploadedFile.name}
                          </span>
                        )}
                        {isLoggedIn && (
                          <button
                            onClick={finishCurrentSession}
                            className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 ring-1 ring-slate-200 transition hover:bg-slate-50 hover:text-slate-800"
                          >
                            Finish
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="min-h-[260px] flex-1 overflow-y-auto rounded-[1.5rem] bg-white/55 px-3 py-4 sm:px-5 sm:py-5 lg:min-h-0">
                <div className="mx-auto max-w-3xl space-y-3.5">
                  {accessReady && !hasActiveSession && (
                    <div className="mx-auto max-w-2xl text-center">
                      <p className="text-sm font-semibold text-slate-700">
                        Ready to help you think through the next step.
                      </p>
                      <p className="mt-1 text-sm text-slate-500">
                        Paste a problem, upload homework, or show where your
                        reasoning started to feel uncertain.
                      </p>
                    </div>
                  )}

                  {visibleMessages.map((message) => (
                    <div
                      key={message.id}
                      className={`stepwise-chat-message flex items-start gap-3 ${
                        message.role === "user" ? "justify-end pr-3" : "pl-1"
                      } ${message.id === 1 ? "justify-center pl-0 pr-0" : ""}`}
                    >
                      {message.role === "assistant" && message.id !== 1 && (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-100 text-xs font-bold text-cyan-700">
                          AI
                        </div>
                      )}

                      <div
                        className={`rounded-3xl px-6 py-5 text-base leading-7 shadow-sm ${
                          message.role === "user"
                            ? "max-w-[62%] rounded-tr-md bg-slate-950 px-5 py-3.5 text-white"
                            : message.id === 1
                              ? "max-w-2xl bg-white px-7 py-5 text-center text-slate-800"
                              : "max-w-[72%] rounded-tl-md bg-white px-5 py-4 text-slate-800"
                        } ${
                          message.id === latestAssistantMessageId
                            ? "stepwise-live-response"
                            : ""
                      }`}
                    >
                      {message.id === streamingMessageId ? (
                        <p className="whitespace-pre-wrap">{message.content}</p>
                      ) : (
                        <MathMessage content={message.content} />
                      )}
                    </div>
                  </div>
                ))}

                  {shouldShowRecommendation && learningRecommendation && (
                    <div className="mx-auto flex max-w-2xl flex-col gap-2.5 rounded-2xl bg-white/80 px-4 py-3 text-sm shadow-sm ring-1 ring-slate-200 sm:flex-row sm:items-center sm:justify-between">
                      <p className="leading-6 text-slate-600">
                        <span className="font-semibold text-slate-900">
                          Checkpoint reached:
                        </span>{" "}
                        {learningRecommendation.suggestedNext}
                      </p>
                      <button
                        onClick={handleRecommendedPractice}
                        disabled={
                          isThinking || isTutorRequestPending ||
                          usageLimitReached ||
                          checkpointPracticeState === "generating"
                        }
                        className="shrink-0 rounded-full bg-cyan-50 px-3.5 py-2 text-xs font-semibold text-cyan-800 hover:bg-cyan-100 disabled:cursor-not-allowed disabled:text-slate-400"
                      >
                        {checkpointPracticeState === "generating"
                          ? "Generating..."
                          : "Practice This"}
                      </button>
                    </div>
                  )}

                  {showConfidenceCheckIn && (
                    <div className="mx-auto max-w-2xl rounded-2xl bg-white/85 px-4 py-3 text-sm shadow-sm ring-1 ring-slate-200">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="font-semibold text-slate-900">
                            How confident do you feel with this?
                          </p>
                          <p className="mt-1 text-xs leading-5 text-slate-500">
                            Your answer tunes the practice queue.
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {confidenceOptions.map((option) => (
                            <button
                              key={option.level}
                              onClick={() => handleConfidenceCheckIn(option.level)}
                              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                                confidenceCheckIn === option.level
                                  ? "bg-slate-950 text-white"
                                  : "bg-slate-50 text-slate-600 hover:bg-cyan-50 hover:text-cyan-800"
                              }`}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {accessReady && !hasActiveSession && (
                    <div className="mx-auto max-w-2xl rounded-[1.5rem] bg-slate-50 px-5 py-3">
                      <p className="text-sm font-semibold text-slate-700">
                        Try a sample problem
                      </p>
                      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                        {emptyStatePrompts.map((prompt) => (
                          <button
                            key={prompt}
                            onClick={() => setAttempt(prompt)}
                            className="rounded-2xl bg-white px-4 py-2 text-left text-sm text-slate-600 shadow-sm hover:text-slate-950"
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {independentCheck && independentCheck.sessionId===sessionId && independentCheck.source===currentProblem.trim() && !activeWorksheetContext && !uploadedFile && (
                    <section className="rounded-2xl border border-cyan-200 bg-white p-4 text-sm text-slate-700" aria-label="Independent practice check">
                      <p className="font-semibold text-slate-900">Independent practice check</p>
                      {independentCheck.status==="offer" && <>
                        <p className="mt-1">Try two fresh equations without hints to check your understanding. This is optional.</p>
                        <button type="button" disabled={isTutorRequestPending||isThinking||isLoadingHistory} onClick={()=>void requestIndependentCheck("start")} className="mt-3 rounded-full bg-cyan-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Start independent check</button>
                      </>}
                      {independentCheck.status==="pending" && <>
                        {independentCheck.difficulty==="challenge" && <p className="mt-1 text-cyan-800 font-medium">Challenge check: you have consistent recent results for this skill.</p>}
                        <p className="mt-1">Enter both final equations without tutor help. You have one scored submission.</p>
                        {independentCheck.questions?.map((question,index)=><label key={index} className="mt-3 block">
                          <span className="block font-medium">{question}</span>
                          <input value={checkAnswers[index]} maxLength={200} disabled={isTutorRequestPending} onChange={event=>setCheckAnswers(current=>current.map((answer,i)=>i===index?event.target.value:answer))}
                            className="mt-1 w-full rounded-xl border border-slate-200 p-2" placeholder="Enter your equation answer" />
                        </label>)}
                        <button type="button" disabled={isTutorRequestPending||checkAnswers.some(answer=>!answer.trim())} onClick={()=>void requestIndependentCheck("submit")} className="mt-3 rounded-full bg-cyan-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Submit both answers</button>
                      </>}
                      {(independentCheck.status==="passed"||independentCheck.status==="review") && <p role="status" className="mt-2">{independentCheck.score}/2 correct. {independentCheck.status==="passed"?"You demonstrated understanding on this check. Keep practicing to build lasting mastery.":"Keep practicing this skill; one check does not define your ability."}</p>}
                      {independentCheck.status==="expired" && <p role="status" className="mt-2">This check expired. You can keep practicing.</p>}
                      {checkNotice && <p role="alert" className="mt-2 text-amber-800">{checkNotice}</p>}
                      <button type="button" disabled={isTutorRequestPending} onClick={()=>{setIndependentCheck(null);setCheckAnswers(["",""]);setCheckNotice("");}} className="ml-2 rounded-full px-3 py-2 text-slate-600 disabled:opacity-50">Return to tutoring</button>
                    </section>
                  )}

                  {remediationOffer && remediationOffer.sessionId === sessionId &&
                    remediationOffer.sourceProblem === currentProblem.trim() &&
                    !activeWorksheetContext && !uploadedFile && !isLoadingHistory && !isTutorRequestPending &&
                    !isThinking && !usageLimitReached && accessReady && !attempt.trim() && (
                    <div className="rounded-2xl border border-cyan-100 bg-cyan-50/60 p-4 text-sm text-slate-700">
                      <p className="font-semibold text-slate-900">Optional practice: {remediationOffer.focus}</p>
                      <p className="mt-1">Try a new problem focused on this step, or keep working on the current one.</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" className="rounded-full bg-cyan-700 px-4 py-2 font-semibold text-white hover:bg-cyan-800"
                          onClick={() => {
                            if (tutorRequestLock.current || !canUseDemo()) return;
                            const sourceAttempt = remediationOffer.sourceAttempt;
                            addMessage("user", "Try targeted practice.");
                            void requestTutorHelp("generate_practice", "Try targeted practice.", { remediationAttempt: sourceAttempt });
                          }}>
                          Try targeted practice
                        </button>
                        <button type="button" className="rounded-full px-4 py-2 font-semibold text-slate-600 hover:bg-white"
                          onClick={() => setRemediationOffer(null)}>Keep working here</button>
                      </div>
                    </div>
                  )}

                  {isSavingTutorResponse && (
                    <p role="status" className="px-4 text-sm text-slate-500">Saving your progress...</p>
                  )}
                  {interruptedRequest && !isTutorRequestPending && !usageLimitReached && (
                    <div className="px-4 text-sm text-slate-600">
                      <button type="button" className="font-semibold text-cyan-700"
                        onClick={() => void requestTutorHelp(interruptedRequest.mode, interruptedRequest.studentMessage, interruptedRequest.options, interruptedRequest.requestId)}>
                        Send again
                      </button>
                      {!isLoggedIn && <p>This starts a new response and uses another demo turn.</p>}
                    </div>
                  )}
                  {isThinking && (
                    <div className="flex items-start gap-3 pl-1">
                      <div className="stepwise-thinking-avatar flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-100 text-xs font-bold text-cyan-700">
                        AI
                      </div>
                      <div className="rounded-3xl rounded-tl-md bg-white px-5 py-3.5 text-sm text-slate-600 shadow-sm">
                        <span>{thinkingLabel}</span>
                        <span className="stepwise-thinking-dots" aria-hidden="true">
                          ...
                        </span>
                      </div>
                    </div>
                  )}

                  {usageLimitReached && (
                    <div className="mx-auto max-w-xl rounded-[1.75rem] bg-white p-6 text-center text-slate-900 shadow-sm ring-1 ring-slate-200">
                      <p className="text-lg font-semibold text-slate-950">
                        Your tutoring access is currently limited.
                      </p>
                      <p className="mt-2 text-sm leading-6 text-slate-500">
                        {serverLimitMessage || "Come back later or try sample practice."}
                      </p>
                      <Link
                        href="/try"
                        className="mt-4 inline-block rounded-full bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-400"
                      >
                        Try free practice
                      </Link>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
              </div>
            </div>
          </div>

          <div className="shrink-0 border-t border-slate-200 bg-white/95 px-5 py-2.5 sm:px-8 lg:px-10">
            <div className="mx-auto max-w-5xl">
              <div
                onDragOver={handleComposerDragOver}
                onDragLeave={handleComposerDragLeave}
                onDrop={handleDrop}
                className={`relative rounded-[1.5rem] border bg-white p-2 shadow-sm shadow-slate-100 transition focus-within:border-cyan-200 focus-within:ring-2 focus-within:ring-cyan-50 ${
                  isComposerDragActive
                    ? "border-cyan-300 ring-4 ring-cyan-100"
                    : "border-slate-200"
                }`}
              >
                {isComposerDragActive && (
                  <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-[1.25rem] bg-cyan-50/90 text-sm font-semibold text-cyan-800 ring-1 ring-cyan-100">
                    Drop your homework here
                  </div>
                )}
                <textarea
                  className="stepwise-input-caret max-h-28 min-h-10 w-full resize-none px-3 py-1.5 text-sm leading-6 text-slate-800 outline-none"
                  aria-label="Your problem, question, or attempted solution"
                  placeholder="Type a problem, question, or where you got stuck..."
                  value={attempt}
                  disabled={isLoadingConversation}
                  onChange={(event) => setAttempt(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                />

                {hintMenuOpen && (
                  <div className="border-t border-slate-100 px-2 py-2">
                    <p className="mb-2 text-xs font-semibold uppercase text-slate-400">
                      Guided hints
                    </p>
                    <p className="mb-2 text-xs text-slate-600">Choose how much or what kind of support you want. Each request uses a tutoring turn. Hints don’t count as independent mastery.</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(currentProblem.trim() || problem.trim()) && (
                        <button type="button" onClick={handleReexplain}
                          disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached || isExtracting || independentCheck?.status === "pending"}
                          className="rounded-full bg-cyan-100 px-3 py-2 text-xs font-semibold text-cyan-900 hover:bg-cyan-200 disabled:opacity-50">
                          Explain a different way
                        </button>
                      )}
                      {hintOptions.map((hint) => (
                        <button
                          key={hint.level}
                          onClick={() => handleHint(hint.level)}
                          disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                          className="rounded-full bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-cyan-50 hover:text-cyan-700 disabled:cursor-not-allowed disabled:text-slate-400"
                        >
                          {hint.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {uploadSelectionError && <p role="alert" className="px-2 py-2 text-sm text-amber-800">{uploadSelectionError}</p>}
                {accessStatus === "error" && (
                  <p role="alert" className="px-2 text-sm text-amber-800">
                    Couldn’t check your account. Your draft is safe. {" "}
                    <button type="button" className="font-semibold underline" onClick={() => {
                      setAccessStatus("loading");
                      setAuthRetry((value) => value + 1);
                    }}>Retry</button>
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 px-2 pt-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <label aria-disabled={attachDisabled} className={`inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 transition ${attachDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-cyan-50 hover:text-cyan-700"}`}>
                      <input
                        className="sr-only"
                        type="file"
                        accept={HOMEWORK_IMAGE_ACCEPT}
                        disabled={attachDisabled}
                        onChange={handleFileInput}
                      />
                      <span aria-hidden="true" className="text-base leading-none">
                        +
                      </span>
                      Attach
                    </label>

                    <p className="text-xs text-slate-500">Crop out names, school IDs, faces and contact details before uploading. Keep personal information out of messages.</p>

                    {uploadedFile && (
                      <span className="max-w-[180px] truncate rounded-full bg-cyan-50 px-3 py-1.5 text-xs font-medium text-cyan-800 sm:max-w-xs">
                        {isExtracting
                          ? "Reading upload..."
                          : confirmedUploadProblem
                            ? `Ready: ${uploadedFile.name}`
                            : uploadedFile.name}
                      </span>
                    )}

                    <p className="text-xs text-slate-500">
                      {!accessReady
                        ? accessStatus === "error" ? "Account check failed · Retry above" : "Checking account access…"
                        : isLoggedIn
                        ? "Free account limits apply · Enter to send"
                        : `Free demo: ${Math.max(0, DEMO_LIMIT - interactions)} responses left · Each reply uses 1 · Enter to send`}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      aria-expanded={hintMenuOpen}
                      onClick={() => setHintMenuOpen((isOpen) => !isOpen)}
                      disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                      className="rounded-full bg-cyan-50 px-3.5 py-1.5 text-sm font-semibold text-cyan-800 transition hover:-translate-y-0.5 hover:bg-cyan-100 disabled:cursor-not-allowed disabled:text-slate-400"
                    >
                      Hints
                    </button>

                    <button
                      onClick={handleCheck}
                      disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                      className="rounded-full bg-slate-950 px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm shadow-slate-200 transition hover:-translate-y-0.5 hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
                    >
                      Check Reasoning
                    </button>

                    <button
                      onClick={handleGenerateSimilarPractice}
                      disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                      className="rounded-full bg-white px-3.5 py-1.5 text-sm font-semibold text-slate-500 ring-1 ring-slate-200 transition hover:-translate-y-0.5 hover:bg-slate-50 hover:text-cyan-700 disabled:cursor-not-allowed disabled:text-slate-400"
                    >
                      Practice
                    </button>

                    <button
                      onClick={handleSendMessage}
                      disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached || !attempt.trim()}
                      className="rounded-full bg-cyan-500 px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm shadow-cyan-100 transition hover:-translate-y-0.5 hover:bg-cyan-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
                    >
                      Send
                    </button>
                  </div>
                </div>
              </div>

              {usageLimitReached && (
                <div className="mt-3 text-center">
                  <Link
                    href="/dashboard"
                    className="text-sm font-semibold text-cyan-700 hover:text-cyan-800"
                  >
                    View account options
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {uploadNeedsConfirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/25 px-4 py-6 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-[2rem] bg-white p-5 shadow-2xl shadow-slate-900/20 ring-1 ring-slate-200">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-base font-semibold text-slate-950">
                  Confirm the problem first
                </p>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">
                  StepWise reads the image before tutoring. Choose the problem,
                  edit the text if needed, then confirm so the tutor does not
                  solve the wrong question.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="rounded-full bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-800">
                    {homeworkAnalysis?.problems?.length
                      ? `${homeworkAnalysis.problems.length} problem${
                          homeworkAnalysis.problems.length === 1 ? "" : "s"
                        } detected`
                      : "No clean problem split yet"}
                  </span>
                  <span className="rounded-full bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-600">
                    Crop or edit before tutoring starts
                  </span>
                </div>
              </div>

              <button
                onClick={() => setHomeworkAnalysis(null)}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-400 hover:bg-slate-50 hover:text-slate-700"
              >
                Close
              </button>
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
              <div className="space-y-3">
                <div className="rounded-[1.5rem] bg-slate-50 p-3 ring-1 ring-slate-200">
                  {uploadPreviewUrl ? (
                    <div
                      className="relative h-72 overflow-hidden rounded-[1.25rem] bg-white bg-contain bg-center bg-no-repeat ring-1 ring-slate-200"
                      style={{ backgroundImage: `url(${uploadPreviewUrl})` }}
                      onPointerDown={
                        cropModeOpen ? handleCropPointerDown : undefined
                      }
                      onPointerMove={
                        cropModeOpen ? handleCropPointerMove : undefined
                      }
                      onPointerUp={cropModeOpen ? handleCropPointerUp : undefined}
                    >
                      {cropModeOpen && (
                        <div className="absolute inset-0 cursor-crosshair bg-slate-950/10">
                          <div className="absolute left-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-slate-700 shadow-sm">
                            Drag around one problem
                          </div>
                        </div>
                      )}

                      {cropDraft && (
                        <div
                          className="absolute border-2 border-cyan-400 bg-cyan-400/15"
                          style={{
                            left: `${cropDraft.x}%`,
                            top: `${cropDraft.y}%`,
                            width: `${cropDraft.width}%`,
                            height: `${cropDraft.height}%`,
                          }}
                        />
                      )}
                    </div>
                  ) : (
                    <div className="rounded-[1.25rem] bg-white p-5 text-sm text-slate-500 ring-1 ring-slate-200">
                      Image preview unavailable. Choose a supported image or paste the problem text.
                    </div>
                  )}
                </div>

                <div className="grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-1">
                  {[
                    "Pick the exact problem card.",
                    "Edit any math that looks off.",
                    "Use crop if the page is crowded.",
                  ].map((tip) => (
                    <div
                      key={tip}
                      className="rounded-2xl bg-white px-3 py-2 leading-5 text-slate-500 ring-1 ring-slate-200"
                    >
                      {tip}
                    </div>
                  ))}
                </div>

                <div className="rounded-[1.5rem] bg-slate-50 p-4 text-sm ring-1 ring-slate-200">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-800">
                      Extraction confidence
                    </span>
                    <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-600 shadow-sm">
                      {Math.round((homeworkAnalysis?.confidence ?? 0) * 100)}%
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    {homeworkAnalysis?.visualSummary ||
                      "StepWise is checking the page layout and visible math."}
                  </p>
                  {homeworkAnalysis?.lowConfidenceReason && (
                    <p className="mt-2 rounded-2xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
                      {homeworkAnalysis.lowConfidenceReason}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <p className="text-xs font-semibold uppercase text-slate-400">
                    Detected problems
                  </p>
                  <div className="mt-2 grid gap-2">
                    {homeworkAnalysis?.problems?.length ? (
                      (homeworkAnalysis.problems ?? []).map((detectedProblem) => (
                        <button
                          key={detectedProblem.id}
                          onClick={() =>
                            handleSelectDetectedProblem(detectedProblem)
                          }
                          className={`rounded-2xl px-4 py-3 text-left text-sm transition ${
                            selectedHomeworkProblem?.id === detectedProblem.id
                              ? "bg-cyan-50 text-slate-900 ring-1 ring-cyan-200"
                              : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-semibold">
                              {detectedProblem.label}
                            </span>
                            <span className="text-xs text-slate-500">
                              {Math.round(detectedProblem.confidence * 100)}%
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
                            {detectedProblem.extractedText}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 shadow-sm">
                              {detectedProblem.subject}
                            </span>
                            {detectedProblem.skills.slice(0, 2).map((skill) => (
                              <span
                                key={skill}
                                className="rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-slate-500 shadow-sm"
                              >
                                {skill}
                              </span>
                            ))}
                          </div>
                        </button>
                      ))
                    ) : (
                      <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-500">
                        I’m not fully confident I separated a problem from this
                        image. Crop the exact question or paste it below.
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="confirmed-problem"
                    className="text-xs font-semibold uppercase text-slate-400"
                  >
                    Extracted problem to confirm
                  </label>
                  <textarea
                    id="confirmed-problem"
                    value={editedExtractedProblem}
                    onChange={(event) =>
                      setEditedExtractedProblem(event.target.value)
                    }
                    className="mt-2 min-h-28 w-full resize-none rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-cyan-300 focus:ring-4 focus:ring-cyan-50"
                    placeholder="Paste or correct the exact problem here..."
                  />
                </div>

                {selectedHomeworkProblem?.visualContext && (
                  <p className="rounded-2xl bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-500">
                    {selectedHomeworkProblem.visualContext}
                  </p>
                )}

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setCropModeOpen((isOpen) => !isOpen)}
                      disabled={!uploadPreviewUrl || isExtracting}
                      className="rounded-full bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400"
                    >
                      {cropModeOpen ? "Cancel Crop" : "Select Different Area"}
                    </button>
                    {cropModeOpen && (
                      <button
                        onClick={handleAnalyzeSelectedArea}
                        disabled={
                          isExtracting ||
                          !cropDraft ||
                          cropDraft.width < 5 ||
                          cropDraft.height < 5
                        }
                        className="rounded-full bg-cyan-50 px-4 py-2 text-xs font-semibold text-cyan-800 hover:bg-cyan-100 disabled:cursor-not-allowed disabled:text-slate-400"
                      >
                        Analyze Selected Area
                      </button>
                    )}
                  </div>

                  <button
                    onClick={handleConfirmDetectedProblem}
                    disabled={isThinking || isTutorRequestPending || isExtracting || !editedExtractedProblem.trim()}
                    className="rounded-full bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-cyan-100 hover:bg-cyan-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
                  >
                    Correct - Start Tutoring
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {practicePickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/25 px-4 py-6 backdrop-blur-sm"
          onClick={() => setPracticePickerOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-[2rem] bg-white p-5 shadow-2xl shadow-slate-900/20 ring-1 ring-slate-200"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-base font-semibold text-slate-950">
                  {practiceTitle}
                </p>
                <p className="mt-1 text-sm leading-6 text-slate-500">
                  {practiceDescription}
                </p>
              </div>

              <button
                onClick={() => setPracticePickerOpen(false)}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-400 hover:bg-slate-50 hover:text-slate-700"
              >
                Close
              </button>
            </div>

            <div className="mt-4 rounded-[1.35rem] bg-slate-50 p-3 ring-1 ring-slate-200/70">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-600 shadow-sm">
                  {practiceState === "starter"
                    ? "Ready to personalize your practice"
                    : practiceState === "checkpoint"
                      ? "Adaptive practice unlocked"
                      : "Current problem first"}
                </span>
                {practiceState !== "starter" &&
                  detectedFocus.skills.slice(0, 3).map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full bg-white px-3 py-1 text-xs font-medium text-cyan-800 shadow-sm"
                    >
                      {skill}
                    </span>
                  ))}
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                {practiceState === "starter"
                  ? "StepWise will ask what you want to work on before generating practice."
                  : practiceState === "checkpoint"
                    ? "Practice is now based on what StepWise has seen in this session."
                    : "StepWise will support this step without introducing another problem."}
              </p>
            </div>

            {shouldShowRecommendation && learningRecommendation && (
              <div className="mt-4 rounded-[1.5rem] bg-cyan-50 p-4 ring-1 ring-cyan-100">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase text-cyan-700">
                      Recommended for you
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {learningRecommendation.difficulty}{" "}
                      {learningRecommendation.topic} -{" "}
                      {learningRecommendation.skills[0]}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      {learningRecommendation.description}
                    </p>
                  </div>

                  <button
                    onClick={handleRecommendedPractice}
                    disabled={
                      isThinking || isTutorRequestPending ||
                      usageLimitReached ||
                      checkpointPracticeState === "generating"
                    }
                    className="shrink-0 rounded-full bg-white px-4 py-2 text-xs font-semibold text-cyan-800 shadow-sm hover:bg-cyan-100 disabled:cursor-not-allowed disabled:text-slate-400"
                  >
                    {checkpointPracticeState === "generating"
                      ? "Generating..."
                      : "Use This"}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-5 space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase text-slate-400">
                  Difficulty
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {practiceDifficulties.map((difficulty) => (
                    <button
                      key={difficulty}
                      onClick={() => setSelectedPracticeDifficulty(difficulty)}
                      className={`rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                        selectedPracticeDifficulty === difficulty
                          ? "bg-slate-950 text-white"
                          : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {difficulty}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase text-slate-400">
                  {practiceState === "starter"
                    ? "Topic"
                    : "Subject"}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(practiceState === "starter"
                    ? practiceTopics
                    : practiceSubjectOptions
                  ).map((topic) => (
                    <button
                      key={topic}
                      onClick={() => {
                        setSelectedPracticeTopic(topic);
                      }}
                      className={`rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                        selectedPracticeTopic === topic
                          ? "bg-cyan-500 text-white shadow-sm shadow-cyan-100"
                          : "bg-slate-50 text-slate-700 hover:bg-cyan-50 hover:text-cyan-700"
                      }`}
                    >
                      {topic}
                    </button>
                  ))}
                </div>
              </div>

              {practiceState === "starter" && (
                <>
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-400">
                      Optional focus skill
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {availablePracticeFocusSkills.map((skill) => (
                        <button
                          key={skill}
                          onClick={() =>
                            setSelectedPracticeFocus((currentFocus) =>
                              currentFocus === skill ? "" : skill
                            )
                          }
                          className={`rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                            selectedPracticeFocus === skill
                              ? "bg-cyan-50 text-cyan-800 ring-1 ring-cyan-200"
                              : "bg-slate-50 text-slate-700 hover:bg-cyan-50 hover:text-cyan-700"
                          }`}
                        >
                          {skill}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="practice-goal"
                      className="text-xs font-semibold uppercase text-slate-400"
                    >
                      Or describe what you&apos;re stuck on
                    </label>
                    <input
                      id="practice-goal"
                      value={practiceGoal}
                      onChange={(event) => setPracticeGoal(event.target.value)}
                      className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-cyan-300 focus:ring-4 focus:ring-cyan-50"
                      placeholder="I struggle with fractions in equations, SAT quadratics, negatives..."
                    />
                  </div>
                </>
              )}

              <div>
                <p className="text-xs font-semibold uppercase text-slate-400">
                  {practiceState === "starter"
                    ? "How would you like to learn this?"
                    : "Practice style"}
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {availablePracticeStyles.map((style) => (
                    <button
                      key={style}
                      onClick={() => setSelectedPracticeStyle(style)}
                      className={`rounded-2xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${
                        selectedPracticeStyle === style
                          ? "bg-cyan-50 text-cyan-800 ring-1 ring-cyan-200"
                          : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500">
                {practiceState === "starter"
                  ? "StepWise will use your topic and support style before creating practice."
                  : practiceState === "checkpoint"
                    ? "Practice now follows your progress, mistakes, and confidence."
                    : "Reasoning comes first. Finish this problem before moving ahead."}
              </p>

              <button
                onClick={handlePracticeGenerate}
                disabled={!accessReady || isThinking || isTutorRequestPending || usageLimitReached}
                className="rounded-full bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-cyan-100 hover:bg-cyan-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
              >
                {practiceState === "starter"
                  ? "Start Practicing"
                  : practiceState === "checkpoint"
                    ? "Generate Adaptive Practice"
                    : "Support This Step"}
              </button>
            </div>
          </div>
        </div>
      )}

      <HelpFeedbackButton
        context={feedbackContext}
        showNudge={showFeedbackNudge}
        className="bottom-24 right-4 sm:bottom-6 sm:right-6"
      />
    </main>
  );
}

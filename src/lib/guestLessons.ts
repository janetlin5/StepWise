// Public, reviewed content only. No free text, identity, persistence, or network.
export type GuestStep = Readonly<{
  prompt: string;
  choices: readonly string[];
  correct: number;
  hint: string;
  explanation: string;
}>;
export type GuestLesson = Readonly<{
  id: string;
  title: string;
  level: string;
  problem: string;
  steps: readonly GuestStep[];
  summary: string;
}>;
export const guestLessons: readonly GuestLesson[] = [
  { id: "arithmetic", title: "Order of operations", level: "Foundations",
    problem: "8 + 3 × 4", steps: [
      { prompt: "Which operation should we do first?", choices: ["8 + 3", "3 × 4", "8 × 4"], correct: 1,
        hint: "Multiplication comes before addition.", explanation: "Right! 3 × 4 = 12, so we now have 8 + 12." },
      { prompt: "What is 8 + 12?", choices: ["20", "44", "15"], correct: 0,
        hint: "8 + 2 makes 10. Add the remaining 10.", explanation: "Exactly! 8 + 12 = 20." }
    ], summary: "Multiply first, then add. The result is 20." },
  { id: "fractions", title: "Adding fractions", level: "Foundations",
    problem: "1/2 + 1/4", steps: [
      { prompt: "Which fraction is equivalent to 1/2 and has denominator 4?", choices: ["1/4", "4/4", "2/4"], correct: 2,
        hint: "Multiply both the numerator and denominator by 2.", explanation: "Correct. 1/2 = 2/4. Now we can add 2/4 + 1/4." },
      { prompt: "How should we add these fractions?", choices: ["Add both denominators", "Add numerators and keep denominator 4", "Multiply both numerators"], correct: 1,
        hint: "Both fractions already describe fourths.", explanation: "Yes! 2 fourths plus 1 fourth is 3 fourths." },
      { prompt: "What is the result?", choices: ["3/8", "2/4", "3/4"], correct: 2,
        hint: "The numerator is 2 + 1, and the denominator stays 4.", explanation: "Correct! The answer is 3/4." }
    ], summary: "Use a common denominator, then add the numerators. The result is 3/4." },
  { id: "algebra", title: "Solving an equation", level: "Algebra",
    problem: "3x + 5 = 17", steps: [
      { prompt: "How can we remove +5 from the left side?", choices: ["Add 5 to both sides", "Divide both sides by 5", "Subtract 5 from both sides"], correct: 2,
        hint: "Use the inverse operation of addition, on both sides.", explanation: "Exactly. Subtract 5 from each side to get 3x = 12." },
      { prompt: "How can we isolate x in 3x = 12?", choices: ["Divide both sides by 3", "Subtract 3 from both sides", "Multiply both sides by 3"], correct: 0,
        hint: "3x means 3 multiplied by x.", explanation: "Right. Divide both sides by 3 to obtain x = 4." },
      { prompt: "Which substitution checks the solution?", choices: ["3 × 5 + 4 = 19", "3 × 4 + 5 = 17", "4 + 5 = 9"], correct: 1,
        hint: "Replace x with 4 in the original equation.", explanation: "Correct. Both sides equal 17, so x = 4 works." }
    ], summary: "Keep both sides balanced, isolate x, and verify by substitution. x = 4." },
  { id: "geometry", title: "Area of a triangle", level: "Geometry",
    problem: "Base = 8 cm, perpendicular height = 5 cm", steps: [
      { prompt: "Which expression finds the area of this triangle?", choices: ["8 + 5", "8 × 5", "(8 × 5) ÷ 2"], correct: 2,
        hint: "A triangle has half the area of a parallelogram with the same base and height.", explanation: "Correct. The area is one-half of base times height." },
      { prompt: "What is (8 × 5) ÷ 2?", choices: ["40 cm²", "20 cm²", "13 cm²"], correct: 1,
        hint: "Multiply 8 by 5, then take half.", explanation: "Yes! 40 divided by 2 is 20 square centimeters." }
    ], summary: "Area = base × perpendicular height ÷ 2 = 20 cm²." }
];
export type GuestProgress = Readonly<{ step: number; hintVisible: boolean; feedback: "none" | "retry" | "correct" }>;
export type GuestAction = { type: "hint" | "next" | "reset" } | { type: "choose"; choice: number };
export const initialGuestProgress = (): GuestProgress => ({ step: 0, hintVisible: false, feedback: "none" });

export function advanceGuestLesson(lesson: GuestLesson, state: GuestProgress, action: GuestAction): GuestProgress {
  if (action.type === "reset") return initialGuestProgress();
  const step = lesson.steps[state.step];
  if (!step) return state; // Complete; only reset can start again.
  if (action.type === "next") {
    return state.feedback === "correct" ? { step: state.step + 1, hintVisible: false, feedback: "none" } : state;
  }
  if (state.feedback === "correct") return state;
  if (action.type === "hint") return { ...state, hintVisible: true };
  if (action.type === "choose" && Number.isInteger(action.choice) && action.choice >= 0 && action.choice < step.choices.length) {
    return { ...state, feedback: action.choice === step.correct ? "correct" : "retry" };
  }
  return state;
}

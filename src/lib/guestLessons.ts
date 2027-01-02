// Public, reviewed content only. No free text, identity, persistence, or network.
export type GuestStep = Readonly<{
  prompt: string;
  choices: readonly string[];
  correct: number;
  cue: string;
  hint: string;
  choiceFeedback: readonly (string | null)[];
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
        cue: "Look at the different operation signs. Which one has priority?",
        choiceFeedback: ["Reading left to right is tempting, but multiplication has priority.", null, "The 8 is joined by addition, not multiplication. Look for the two factors."],
        hint: "Multiplication comes before addition.", explanation: "Right! 3 × 4 = 12, so we now have 8 + 12." },
      { prompt: "What is 8 + 12?", choices: ["20", "44", "15"], correct: 0,
        cue: "Try breaking 12 into 2 and 10.",
        choiceFeedback: [null, "Adding is different from joining digits. Count on from 8 by twelve.", "That is less than the sum of 8 and 12. Try adding in two parts."],
        hint: "8 + 2 makes 10. Add the remaining 10.", explanation: "Exactly! 8 + 12 = 20." }
    ], summary: "Multiply first, then add. The result is 20." },
  { id: "fractions", title: "Adding fractions", level: "Foundations",
    problem: "1/2 + 1/4", steps: [
      { prompt: "Which fraction is equivalent to 1/2 and has denominator 4?", choices: ["1/4", "4/4", "2/4"], correct: 2,
        cue: "The size of the fraction must stay the same even when the pieces change.",
        choiceFeedback: ["One fourth is smaller than one half; only the denominator changed.", "Four fourths is one whole, not one half.", null],
        hint: "Multiply both the numerator and denominator by 2.", explanation: "Correct. 1/2 = 2/4. Now we can add 2/4 + 1/4." },
      { prompt: "How should we add these fractions?", choices: ["Add both denominators", "Add numerators and keep denominator 4", "Multiply both numerators"], correct: 1,
        cue: "Imagine pieces of one pizza cut into equal fourths.",
        choiceFeedback: ["Adding denominators would change the size of the pieces.", null, "Multiplication would describe a different operation. We are combining pieces."],
        hint: "Both fractions already describe fourths.", explanation: "Yes! 2 fourths plus 1 fourth is 3 fourths." },
      { prompt: "What is the result?", choices: ["3/8", "2/4", "3/4"], correct: 2,
        cue: "Count the fourth-sized pieces, not the number of sections in their denominators.",
        choiceFeedback: ["Eighths have a different size than the fourths we started with.", "That represents only the first fraction. Include the extra fourth.", null],
        hint: "The numerator is 2 + 1, and the denominator stays 4.", explanation: "Correct! The answer is 3/4." }
    ], summary: "Use a common denominator, then add the numerators. The result is 3/4." },
  { id: "algebra", title: "Solving an equation", level: "Algebra",
    problem: "3x + 5 = 17", steps: [
      { prompt: "How can we remove +5 from the left side?", choices: ["Add 5 to both sides", "Divide both sides by 5", "Subtract 5 from both sides"], correct: 2,
        cue: "Which operation undoes adding a number?",
        choiceFeedback: ["Adding another 5 moves the constant farther from zero.", "Dividing does not directly undo the added constant.", null],
        hint: "Use the inverse operation of addition, on both sides.", explanation: "Exactly. Subtract 5 from each side to get 3x = 12." },
      { prompt: "How can we isolate x in 3x = 12?", choices: ["Divide both sides by 3", "Subtract 3 from both sides", "Multiply both sides by 3"], correct: 0,
        cue: "What operation undoes multiplication?",
        choiceFeedback: [null, "Subtracting 3 does not undo multiplying x by 3.", "Multiplying by 3 again increases the coefficient, rather than removing it."],
        hint: "3x means 3 multiplied by x.", explanation: "Right. Divide both sides by 3 to obtain x = 4." },
      { prompt: "Which substitution checks the solution?", choices: ["3 × 5 + 4 = 19", "3 × 4 + 5 = 17", "4 + 5 = 9"], correct: 1,
        cue: "Keep the original equation and replace only the variable.",
        choiceFeedback: ["The value of x is 4, and the constant is still 5. Keep their roles.", null, "The original equation contains 3 times x, not just x."],
        hint: "Replace x with 4 in the original equation.", explanation: "Correct. Both sides equal 17, so x = 4 works." }
    ], summary: "Keep both sides balanced, isolate x, and verify by substitution. x = 4." },
  { id: "geometry", title: "Area of a triangle", level: "Geometry",
    problem: "Base = 8 cm, perpendicular height = 5 cm", steps: [
      { prompt: "Which expression finds the area of this triangle?", choices: ["8 + 5", "8 × 5", "(8 × 5) ÷ 2"], correct: 2,
        cue: "Think of a rectangle with that base and perpendicular height. How is a triangle related?",
        choiceFeedback: ["Adding lengths does not measure a two-dimensional area.", "That gives the area of a rectangle with the same base and height.", null],
        hint: "A triangle has half the area of a parallelogram with the same base and height.", explanation: "Correct. The area is one-half of base times height." },
      { prompt: "What is (8 × 5) ÷ 2?", choices: ["40 cm²", "20 cm²", "13 cm²"], correct: 1,
        cue: "Find the product first, then halve it.",
        choiceFeedback: ["That is the product before taking half.", null, "13 comes from adding the lengths. The expression uses multiplication and division."],
        hint: "Multiply 8 by 5, then take half.", explanation: "Yes! 40 divided by 2 is 20 square centimeters." }
    ], summary: "Area = base × perpendicular height ÷ 2 = 20 cm²." }
];
export type GuestProgress = Readonly<{
  step: number; hintVisible: boolean; hintDepth: 1 | 2;
  feedback: "none" | "retry" | "correct"; lastChoice: number | null;
}>;
export type GuestAction = { type: "hint" | "moreHelp" | "hideHint" | "next" | "reset" } | { type: "choose"; choice: number };
export const initialGuestProgress = (): GuestProgress => ({ step: 0, hintVisible: false, hintDepth: 1, feedback: "none", lastChoice: null });

export function advanceGuestLesson(lesson: GuestLesson, state: GuestProgress, action: GuestAction): GuestProgress {
  if (action.type === "reset") return initialGuestProgress();
  const step = lesson.steps[state.step];
  if (!step) return state; // Complete; only reset can start again.
  if (action.type === "next") {
    return state.feedback === "correct" ? { ...initialGuestProgress(), step: state.step + 1 } : state;
  }
  if (state.feedback === "correct") return state;
  if (action.type === "hint") return state.hintVisible ? state : { ...state, hintVisible: true };
  if (action.type === "moreHelp") return state.hintVisible && state.hintDepth === 1 ? { ...state, hintDepth: 2 } : state;
  if (action.type === "hideHint") return state.hintVisible ? { ...state, hintVisible: false } : state;
  if (action.type === "choose" && Number.isInteger(action.choice) && action.choice >= 0 && action.choice < step.choices.length) {
    return action.choice === state.lastChoice ? state : { ...state, lastChoice: action.choice, feedback: action.choice === step.correct ? "correct" : "retry" };
  }
  return state;
}

// Fresh, reviewed questions are distinct from the guided examples; a single
// multiple-choice response is practice feedback, not verified mastery.
export const guestChecks: Readonly<Record<string, Readonly<{
  prompt: string; choices: readonly string[]; correct: number; explanation: string;
}>>> = {
  arithmetic: {prompt:"What is 6 + 2 × 5?",choices:["40","16","30"],correct:1,explanation:"Multiply 2 × 5 = 10 first, then add 6 to get 16."},
  fractions: {prompt:"What is 1/3 + 1/6?",choices:["2/9","1/2","2/6"],correct:1,explanation:"1/3 = 2/6. Add 1/6 to get 3/6 = 1/2."},
  algebra: {prompt:"Solve 2x + 3 = 15.",choices:["x = 9","x = 5","x = 6"],correct:2,explanation:"Subtract 3 on both sides to get 2x = 12, then divide by 2. x = 6."},
  geometry: {prompt:"A triangle has base 10 cm and perpendicular height 6 cm. What is its area?",choices:["30 cm²","60 cm²","16 cm²"],correct:0,explanation:"10 × 6 ÷ 2 = 30 square centimeters."},
};
type GuestQuestion = Readonly<{ prompt: string; choices: readonly string[]; correct: number; explanation: string }>;
type FollowupKind = "reinforce" | "apply";

// The next task uses only the first fresh response, not guided retries or hint
// counts. This is a narrow practice recommendation, not a model of the learner.
export const guestFollowups: Readonly<Record<string, Readonly<Record<FollowupKind, GuestQuestion>>>> = {
  arithmetic: {
    reinforce: {prompt: "What is 7 + 4 × 3?", choices: ["33", "19", "25"], correct: 1, explanation: "Multiply 4 × 3 = 12 first. Then 7 + 12 = 19."},
    apply: {prompt: "You have 5 pencils and buy 3 packs of 4 pencils. How many pencils do you have?", choices: ["32", "12", "17"], correct: 2, explanation: "Three packs contain 3 × 4 = 12 pencils. Add the original 5 to get 17."}
  },
  fractions: {
    reinforce: {prompt: "What is 1/4 + 1/8?", choices: ["3/8", "2/12", "2/8"], correct: 0, explanation: "1/4 = 2/8. Add 1/8 to get 3/8."},
    apply: {prompt: "A recipe uses 1/2 cup of milk and another 1/3 cup. How much milk is that?", choices: ["2/5 cup", "5/6 cup", "2/6 cup"], correct: 1, explanation: "Use sixths: 1/2 = 3/6 and 1/3 = 2/6. The total is 5/6 cup."}
  },
  algebra: {
    reinforce: {prompt: "Solve 4x + 2 = 22.", choices: ["x = 6", "x = 20", "x = 5"], correct: 2, explanation: "Subtract 2 from both sides to get 4x = 20, then divide by 4."},
    apply: {prompt: "Three identical notebooks plus a $2 pen cost $17. What is the price of one notebook?", choices: ["$5", "$15", "$6"], correct: 0, explanation: "Let x be the notebook price. The equation is 3x + 2 = 17. Subtract 2 and divide by 3 to get $5."}
  },
  geometry: {
    reinforce: {prompt: "A triangle has base 12 cm and perpendicular height 4 cm. What is its area?", choices: ["48 cm²", "24 cm²", "16 cm²"], correct: 1, explanation: "Multiply 12 × 4 and then divide by 2 to get 24 cm²."},
    apply: {prompt: "A rectangular sheet is 9 cm by 6 cm. A diagonal cuts it into two equal triangles. What is the area of one triangle?", choices: ["54 cm²", "15 cm²", "27 cm²"], correct: 2, explanation: "The rectangle has area 9 × 6 = 54 cm². The diagonal divides it in half, so one triangle has area 27 cm²."}
  },
};

export function guestFollowupKind(lessonId: string, answer: number | null): FollowupKind | null {
  if (!Object.hasOwn(guestChecks, lessonId) || !Object.hasOwn(guestFollowups, lessonId)) return null;
  const check = guestChecks[lessonId];
  if (!check || answer === null || !Number.isInteger(answer) || answer < 0 || answer >= check.choices.length) return null;
  return answer === check.correct ? "apply" : "reinforce";
}

type TopicProgress = Readonly<{progress: GuestProgress; answer: number | null; followupStarted: boolean; followupAnswer: number | null}>;
export type GuestJourney = Readonly<{selected:number; topics:readonly TopicProgress[]}>;
export type GuestJourneyAction = GuestAction | {type:"topic";index:number} | {type:"check";choice:number} | {type:"startFollowup"} | {type:"followup";choice:number};
const initialTopic = (): TopicProgress => ({progress:initialGuestProgress(),answer:null,followupStarted:false,followupAnswer:null});
export const initialGuestJourney = ():GuestJourney => ({
  selected:0,topics:guestLessons.map(initialTopic)
});
export function advanceGuestJourney(state:GuestJourney, action:GuestJourneyAction):GuestJourney {
  if(action.type==="topic") {
    return Number.isInteger(action.index)&&action.index>=0&&action.index<guestLessons.length&&action.index!==state.selected
      ? {...state,selected:action.index}:state;
  }
  const lesson=guestLessons[state.selected], current=state.topics[state.selected];
  let updated=current;
  if(action.type==="check") {
    const check=guestChecks[lesson.id];
    if(current.progress.step!==lesson.steps.length||current.answer!==null||!Number.isInteger(action.choice)||action.choice<0||action.choice>=check.choices.length)return state;
    updated={...current,answer:action.choice};
  } else if(action.type==="startFollowup" || action.type==="followup") {
    const kind=guestFollowupKind(lesson.id,current.answer);
    if(current.progress.step!==lesson.steps.length||!kind)return state;
    if(action.type==="startFollowup") {
      if(current.followupStarted)return state;
      updated={...current,followupStarted:true};
    } else {
      const question=guestFollowups[lesson.id][kind];
      if(!current.followupStarted||current.followupAnswer!==null||!Number.isInteger(action.choice)||action.choice<0||action.choice>=question.choices.length)return state;
      updated={...current,followupAnswer:action.choice};
    }
  } else if(action.type==="reset") updated=initialTopic();
  else {
    const progress=advanceGuestLesson(lesson,current.progress,action);
    if(progress===current.progress)return state;
    updated={...current,progress};
  }
  return {...state,topics:state.topics.map((topic,index)=>index===state.selected?updated:topic)};
}

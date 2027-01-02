import { normalizeAnswerExpression } from "./answerExpression";
import type OpenAI from "openai";
import type { CoordinateEvaluation, LinearErrorPattern } from "./coordinateGrading";

type Q = [bigint, bigint];
type Poly = Map<string, Q>;
const zero: Q = [BigInt(0), BigInt(1)];
const one: Q = [BigInt(1), BigInt(1)];
function q(n: bigint, d = BigInt(1)): Q {
  if (!d) throw Error("Division by zero");
  let a = n < 0 ? -n : n, b = d < 0 ? -d : d;
  while (b) [a, b] = [b, a % b];
  const g = a || BigInt(1);
  return d < 0 ? [-n / g, -d / g] : [n / g, d / g];
}
const add = (a: Q, b: Q) => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const mul = (a: Q, b: Q) => q(a[0] * b[0], a[1] * b[1]);
const neg = (a: Q): Q => [-a[0], a[1]];
function sum(a: Poly, b: Poly, negative = false): Poly {
  const out = new Map(a);
  for (const [key, value] of b) out.set(key, add(out.get(key) ?? zero, negative ? neg(value) : value));
  return new Map([...out].filter(([, value]) => value[0] !== BigInt(0)));
}
function product(a: Poly, b: Poly): Poly {
  let out: Poly = new Map();
  for (const [ak, av] of a) for (const [bk, bv] of b) {
    const [ax, ay] = ak.split(',').map(Number), [bx, by] = bk.split(',').map(Number);
    if (ax + ay + bx + by > 2) throw Error("Unsupported degree");
    out = sum(out, new Map([[`${ax + bx},${ay + by}`, mul(av, bv)]]));
  }
  return out;
}

function normalize(text: string) {
  let s = text.replace(/[−–—]/g, '-').replace(/²/g, '^2').replace(/[×·]/g, '*')
    .replace(/\\(?:left|right)/g, '').replace(/\\[()[\]]|\$/g, '')
    .replace(/\\(?:cdot|times)/g, '*').replace(/\^\{([012])\}/g, '^$1');
  // Expand innermost LaTeX fractions, preserving grouping in both operands.
  for (let i = 0; i < 8 && /\\(?:d?frac)/.test(s); i++) {
    s = s.replace(/\\(?:d?frac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))');
  }
  return s.replace(/\^\{([012])\}/g, '^$1').replace(/[{}]/g, m => m === '{' ? '(' : ')');
}

/** A deliberately small parser: exact rational coefficients, x/y, degree <= 2.
 * No eval, variable denominators, roots, functions, or guessed OCR repairs.
 */
function parseSides(text: string): [Poly, Poly] {
  const s = normalize(text);
  if (s.length > 1000 || !/^[\s\d.xy+*/^()=\-]+$/.test(s)) throw Error("Unsupported notation");
  const tokens = s.match(/\d+(?:\.\d+)?|\.\d+|[xy+*/^()=\-]/g) ?? [];
  // Reject whitespace inside numeric literals, stray decimal points, etc.
  if (tokens.join('') !== s.replace(/\s/g, '')) throw Error("Invalid tokens");
  let i = 0;
  const constant = (v: Q): Poly => new Map(v[0] ? [['0,0', v]] : []);
  function atom(): Poly {
    const t = tokens[i++];
    if (t === '(') { const value = expression(); if (tokens[i++] !== ')') throw Error("Unclosed group"); return value; }
    if (t === 'x' || t === 'y') return new Map([[t === 'x' ? '1,0' : '0,1', one]]);
    if (!t || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(t) || t.length > 60) throw Error("Invalid atom");
    return constant(q(BigInt(t.replace('.', '')), BigInt(10) ** BigInt(t.split('.')[1]?.length ?? 0)));
  }
  function power(): Poly {
    const base = atom();
    if (tokens[i] !== '^') return base;
    i++;
    const exponent = tokens[i++];
    if (!['0', '1', '2'].includes(exponent)) throw Error("Unsupported exponent");
    return exponent === '0' ? constant(one) : exponent === '1' ? base : product(base, base);
  }
  function unary(): Poly {
    if (tokens[i] === '+') { i++; return unary(); }
    if (tokens[i] === '-') { i++; return product(constant(neg(one)), unary()); }
    return power();
  }
  function term(): Poly {
    let value = unary();
    while (i < tokens.length) {
      const t = tokens[i];
      if (t === '*' || t === '/') {
        i++;
        const right = unary();
        if (t === '*') value = product(value, right);
        else {
          if (right.size !== 1 || !right.has('0,0')) throw Error("Nonconstant divisor");
          const v = right.get('0,0')!;
          value = product(value, constant(q(v[1], v[0])));
        }
      } else if (t === 'x' || t === 'y' || t === '(') value = product(value, power());
      else break;
    }
    return value;
  }
  function expression(): Poly {
    let value = term();
    while (tokens[i] === '+' || tokens[i] === '-') {
      const negative = tokens[i++] === '-';
      value = sum(value, term(), negative);
    }
    return value;
  }
  const left = expression();
  if (tokens[i++] !== '=') throw Error("Missing equals");
  const right = expression();
  if (i !== tokens.length) throw Error("Trailing input");
  return [left, right];
}

function parseEquation(text: string): Poly {
  const [left,right]=parseSides(text);
  const result = sum(left, right, true);
  if (!result.size || ![...result.keys()].some(k => k !== '0,0')) throw Error("No unique relation");
  return result;
}

/** Compare original quantities on each side, not merely a shared solution.
 * Side order and commutative/repeated addition are accepted. Moving terms,
 * scaling the whole equation or submitting x=answer is not model evidence.
 */
export function originalModelMatches(expected:string,submitted:string):boolean|null {
  try {
    const normalized=normalizeAnswerExpression(submitted).toLowerCase();
    if(normalized.length>160||/y/.test(normalized))return null;
    const [a,b]=parseSides(expected),[c,d]=parseSides(normalized);
    if([c,d].some(side=>[...side.keys()].some(k=>!["0,0","1,0"].includes(k))))return null;
    const same=(left:Poly,right:Poly)=>left.size===right.size&&[...left].every(([key,v])=>{
      const w=right.get(key);return !!w&&v[0]===w[0]&&v[1]===w[1];
    });
    return same(a,c)&&same(b,d)||same(a,d)&&same(b,c);
  }catch{return null;}
}

export function submittedEquation(text: string): string | null {
  const s = normalizeAnswerExpression(text);
  try { parseEquation(s); return s; } catch { return null; }
}

function realEllipse(p: Poly) {
  if (p.has('1,1')) return false;
  const a = p.get('2,0'), c = p.get('0,2');
  if (!a || !c || a[0] * c[0] <= 0) return false;
  const d = p.get('1,0') ?? zero, e = p.get('0,1') ?? zero;
  const quotientSquare = (v: Q, base: Q) => mul(mul(v, v), q(base[1], BigInt(4) * base[0]));
  const rhs = add(add(neg(p.get('0,0') ?? zero), quotientSquare(d, a)), quotientSquare(e, c));
  return rhs[0] * a[0] > 0;
}

/** true proves equivalence. false is reserved for distinct real ellipses or lines.
 * Other non-proportional relations remain unsupported, never guessed unequal.
 */
export function equationsEquivalent(expected: string, submitted: string): boolean | null {
  try {
    const a = parseEquation(expected), b = parseEquation(submitted);
    const [key, coefficient] = [...a][0];
    const other = b.get(key);
    if (other && a.size === b.size && [...a].every(([k, v]) => {
      const w = b.get(k);
      return !!w && add(mul(v, other), neg(mul(w, coefficient)))[0] === BigInt(0);
    })) return true;
    const line = (p: Poly) => [...p.keys()].every(k => ['0,0', '1,0', '0,1'].includes(k));
    return (realEllipse(a) && realEllipse(b)) || (line(a) && line(b)) ? false : null;
  } catch { return null; }
}

export function equationTarget(text: string) {
  const number = text.match(/(?:#|\bproblem\s*|\bquestion\s*)\s*(\d+[a-z]?)/i)?.[1];
  return `Find the requested equation or an equivalent reformulation of the original equation.${number ? ` Use problem #${number}.` : ''}`;
}

type LinearFeedback = Pick<CoordinateEvaluation, "explanation" | "correctPieces" | "incorrectPieces" | "nextAction" | "observedError">;

const qEqual = (a: Q, b: Q) => a[0] * b[1] === b[0] * a[1];
const signedCoefficient = (value: string) => value === "" || value === "+" ? BigInt(1) : value === "-" ? BigInt(-1) : BigInt(value);

/** Only suggest a cause when the wrong result matches one supported signature.
 * Two matching signatures or unsupported notation => use a neutral next-step
 * question. No claims about the learner's thoughts, no final answer in a hint. */
function linearFeedback(original: string, candidate: string, submitted: Poly, axis: string, variable: string, isolated: boolean): LinearFeedback {
  const task = original.replace(/\s+/g, "").match(/^([+-]?\d{0,6})([xy])(?:([+-]\d{1,6}))?=([+-]?\d{1,6})$/);
  const generic: LinearFeedback = {
    explanation: "Your equation has a different solution from the original.",
    correctPieces: [], incorrectPieces: ["Equation equivalence"],
    nextAction: "Check that you perform the same operation on both sides.",
  };
  if (!task) return generic;
  const a = signedCoefficient(task[1]), b = BigInt(task[3] ?? "0"), c = BigInt(task[4]);
  if (!a) return generic;
  const undoConstant = b > 0 ? `What is ${c} − ${b} when you subtract ${b} on both sides?` :
    b < 0 ? `What is ${c} + ${-b} when you add ${-b} on both sides?` : "";
  const coefficientHint = `Which operation undoes multiplying ${variable} by ${a}?`;
  const step = candidate.replace(/\s+/g, "").match(/^([+-]?\d{0,6})([xy])=([+-]?\d{1,6})$/);
  const isIntermediate = !isolated && step && step[2] === variable && signedCoefficient(step[1]) === a;
  if (isIntermediate && b !== BigInt(0)) {
    const rhs = BigInt(step[3]);
    const common: LinearFeedback = {
      explanation: "You kept the variable term, but the number on the other side needs another look.",
      correctPieces: ["Variable term"], incorrectPieces: ["Arithmetic on the right-hand side"],
      nextAction: undoConstant,
    };
    if (rhs === c + b) return {...common, observedError: "constant_same_direction",
      explanation: "That result matches applying the constant in the same direction, rather than undoing it."};
    if (rhs === c) return {...common, observedError: "constant_removed_one_side",
      explanation: "The constant is gone on the left, but the right-hand side stayed the same."};
    return common;
  }
  if (!isolated) return generic;
  const coefficient = submitted.get(axis)!;
  const value = mul(neg(submitted.get("0,0") ?? zero), q(coefficient[1], coefficient[0]));
  const afterConstant = c - b;
  const matches: Array<{ code: LinearErrorPattern; feedback: string; hint: string }> = [];
  if (a !== BigInt(1) && qEqual(value, q(afterConstant))) matches.push({
    code: "coefficient_not_removed", feedback: b === BigInt(0) ? "That value matches the original right-hand side, before undoing the coefficient." : "That value matches the result after moving the constant, but before undoing the coefficient.",
    hint: coefficientHint,
  });
  if (b !== BigInt(0) && qEqual(value, q(c, a))) matches.push({
    code: "constant_not_removed", feedback: "That value matches dividing the original right-hand side by the coefficient without first accounting for the constant.",
    hint: undoConstant,
  });
  if (a !== BigInt(1) && a !== BigInt(-1) && qEqual(value, q(afterConstant * a))) matches.push({
    code: "coefficient_multiplied", feedback: b === BigInt(0) ? "That value matches multiplying the right-hand side by the coefficient, rather than undoing the multiplication." : "That value matches multiplying by the coefficient after moving the constant, rather than undoing the multiplication.",
    hint: coefficientHint,
  });
  if (matches.length === 1) return {
    ...generic, observedError: matches[0].code, explanation: matches[0].feedback,
    nextAction: matches[0].hint,
  };
  // No unique supported signature: ask for an intermediate step instead of
  // guessing the cause. For a two-step problem, begin with the constant.
  return {...generic, nextAction: undoConstant || coefficientHint};
}

/** Exact offline grading for an explicitly stated, single-variable linear solve.
 * Never infer which task the student meant from prose, a worksheet or history.
 * Unsupported forms retain the existing metered solver path. */
export function gradeExplicitLinearSolve(problem: string, studentMessage: string): CoordinateEvaluation | null {
  const task = problem.trim().match(/^solve(?:\s+for\s+([xy]))?\s*:?\s+([^\r\n]+?)\.?$/i);
  if (!task) return null;
  const original = normalize(task[2]);
  const candidate = submittedEquation(studentMessage);
  if (!candidate || /\^/.test(original) || /\^/.test(normalize(candidate))) return null;
  try {
    const expected = parseEquation(original);
    const submitted = parseEquation(candidate);
    const axis = expected.has('1,0') ? '1,0' : '0,1';
    const variable = axis === '1,0' ? 'x' : 'y';
    const isSingleLine = (p: Poly) => p.has(axis) && [...p.keys()].every(k => k === axis || k === '0,0');
    // Reject mixed-variable notation even if a variable algebraically cancels.
    const other = variable === 'x' ? /y/ : /x/;
    if (!isSingleLine(expected) || !isSingleLine(submitted) || other.test(original) || other.test(normalize(candidate)) ||
        (task[1] && task[1].toLowerCase() !== variable)) return null;
    const equivalent = equationsEquivalent(original, candidate);
    if (equivalent === null) return null;
    const normalized = normalize(candidate).trim();
    const [left, right] = normalized.split('=');
    const isolated = (left.trim() === variable && !/[xy]/.test(right)) ||
      (right.trim() === variable && !/[xy]/.test(left));
    if (equivalent) {
      return { verdict: 'correct', confidence: 1, completedProblem: isolated,
        explanation: isolated ? 'Your value satisfies the original equation.' : 'Your equation has the same solution as the original, but the variable is not isolated yet.',
        correctPieces: [isolated ? 'Solution' : 'Equivalent step'], incorrectPieces: [],
        nextAction: isolated ? '' : `Try isolating ${variable} on its own.` };
    }
    return { verdict: 'incorrect', confidence: 1, completedProblem: false,
      ...linearFeedback(original, normalized, submitted, axis, variable, isolated) };
  } catch { return null; }
}

/** A new, bounded, locally checked exercise derived from a supported wrong step.
 * This is practice selection, not proof of a historical learner weakness.
 * Regrade supplied evidence every time; never accept a client error code.
 * Only the question and focus leave this function, not its solution. */
export function createTargetedLinearPractice(problem: string, attempt: string): { currentProblem: string; focus: string } | null {
  const result = gradeExplicitLinearSolve(problem, attempt);
  if (result?.verdict !== "incorrect" || !result.observedError) return null;
  const task = problem.trim().match(/^solve(?:\s+for\s+([xy]))?\s*:?\s+([^\r\n]+?)\.?$/i);
  if (!task) return null;
  const source = normalize(task[2]);
  const canonical = source.replace(/\s+/g, "").match(/^([+-]?\d{0,6})([xy])(?:([+-]\d{1,6}))?=([+-]?\d{1,6})$/);
  const submitted = submittedEquation(attempt);
  if (!canonical || !submitted) return null;
  const [ , coefficient, variable, constant = "0", rhs ] = canonical;
  const a = signedCoefficient(coefficient), b = BigInt(constant), c = BigInt(rhs);
  const constantFocus = result.observedError === "constant_same_direction" || result.observedError === "constant_removed_one_side" || (result.observedError === "constant_not_removed" && a === BigInt(1));
  const orderFocus = result.observedError === "constant_not_removed" && !constantFocus;
  const focus = constantFocus ? "Balancing both sides" : orderFocus ? "Undoing operations in order" : "Undoing multiplication";
  // Finite deterministic candidates, preserving relevant signs while reducing
  // extraneous complexity. A distinct root prevents answer reuse from the source.
  const seed = Number((a*a + b*b + c*c) % BigInt(6));
  const roots = [-3, -2, 2, 3, 5, 7];
  for (let i = 0; i < roots.length; i++) {
    const solution = roots[(seed + i) % roots.length];
    const nextA = constantFocus ? 1 : (a < 0 ? -1 : 1) * (2 + (seed + i) % 3);
    const nextB = constantFocus || orderFocus ? (b < 0 ? -1 : 1) * (3 + (seed + i) % 5) : 0;
    const nextC = nextA * solution + nextB;
    const equation = `${nextA === 1 ? "" : nextA}${variable}${nextB > 0 ? ` + ${nextB}` : nextB < 0 ? ` - ${-nextB}` : ""} = ${nextC}`;
    const currentProblem = `Solve ${equation}.`;
    const checked = gradeExplicitLinearSolve(currentProblem, `${variable}=${solution}`);
    // Explicitly prove the new problem has the intended solution, differs
    // from the source and cannot be solved by repeating the wrong submission.
    if (checked?.verdict === "correct" && checked.completedProblem &&
        equationsEquivalent(source, equation) === false &&
        equationsEquivalent(submitted, equation) === false) return { currentProblem, focus };
  }
  return null;
}

export async function evaluateEquationAnswer({ openai, problem, studentMessage }: {
  openai: OpenAI; problem: string; studentMessage: string;
}): Promise<CoordinateEvaluation | null> {
  const local = gradeExplicitLinearSolve(problem, studentMessage);
  if (local) return local;
  const submitted = submittedEquation(studentMessage);
  if (!submitted) return null;
  const ambiguous = (): CoordinateEvaluation => ({ verdict: 'ambiguous', explanation: 'I can’t verify this equation confidently from the current problem.', correctPieces: [], incorrectPieces: [], confidence: 0, nextAction: 'Please confirm the exact original problem.' });
  if (!problem.trim() || problem.trim() === studentMessage.trim()) return ambiguous();
  try {
    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL ?? 'gpt-4.1-mini', temperature: 0, max_completion_tokens: 350,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Independently determine the expected equation from the original problem, ignoring student attempts or proposed answers in the context. If an equation is already given, return that original relation so an equivalent intermediate reformulation can be checked; do not require a completed full solution. If asked to construct an equation from givens, compute it. Return JSON only: {"answerType":"equation|ambiguous","expected":"equation using x, y, rational coefficients, parentheses, ^2, and ="}. Do not grade or return a verdict. Use ambiguous if the intended problem cannot be identified.' },
        { role: 'user', content: `${equationTarget(studentMessage)}\nOriginal problem:\n${problem}` },
      ],
    });
    const result = JSON.parse(response.choices[0]?.message.content ?? '');
    if (result.answerType !== 'equation' || typeof result.expected !== 'string') return ambiguous();
    const equivalent = equationsEquivalent(result.expected, submitted);
    if (equivalent === null) return ambiguous();
    // For a simple isolation step, point to the arithmetic that changed the
    // constant rather than suggesting a coefficient error.
    const linear = result.expected.replace(/\s+/g, '').match(/^(-?\d*)([a-z])([+-]\d+)=(-?\d+)$/i);
    const step = submitted.replace(/\s+/g, '').match(/^(-?\d*)([a-z])=(-?\d+)$/i);
    if (!equivalent && linear && step && linear[1] === step[1] && linear[2] === step[2]) {
      const constant = Number(linear[3]);
      const right = Number(linear[4]);
      const operation = constant >= 0 ? 'subtract' : 'add';
      return { verdict: 'incorrect', confidence: 1,
        explanation: `You kept the variable term, but the number on the other side needs another look.`,
        correctPieces: ['Variable term'], incorrectPieces: ['Arithmetic on the right-hand side'],
        nextAction: `What is ${right} ${constant >= 0 ? '−' : '+'} ${Math.abs(constant)} when you ${operation} ${Math.abs(constant)} on both sides?` };
    }
    return { verdict: equivalent ? 'correct' : 'incorrect',
      explanation: equivalent ? 'Your equation is mathematically equivalent; decimal coefficients and fractions can express the same values.' : 'The equation does not match the expected relation. Check the coefficients and signs.',
      correctPieces: equivalent ? ['Equivalent equation'] : [], incorrectPieces: equivalent ? [] : ['Equation coefficients or signs'],
      confidence: 1, nextAction: equivalent ? '' : 'Check each coefficient against the original equation.' };
  } catch { return ambiguous(); }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const expression = {};
new Function('exports', ts.transpileModule(fs.readFileSync('src/lib/answerExpression.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(expression);
const js = ts.transpileModule(fs.readFileSync('src/lib/equationGrading.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = {};
new Function('exports', 'require', js)(mod, () => expression);
const { equationsEquivalent: eq, submittedEquation, evaluateEquationAnswer } = mod;

test('accepts exact decimal/fraction equivalence for the reported ellipse', () => {
  for (const attempt of ['(1/18)x² + .5y^2 = 1', 'y^2/2+x^2/18=1', 'x^2+9y^2-18=0', '18=x^2+9y^2', '-x^2-9y^2=-18', String.raw`\frac{x^{2}}{18}+\frac{y^{2}}{2}=1`]) {
    assert.equal(eq('x^2+9y^2=18', attempt), true, attempt);
  }
});

test('preserves signs and rejects wrong ellipse coefficients', () => {
  assert.equal(eq('x^2/18+y^2/2=1', 'x^2/18+.05y^2=1'), false);
  assert.equal(eq('(x-2)^2/9+(y+1)^2/4=1', '(x-2)^2/9+(y-1)^2/4=1'), false);
  assert.equal(eq('(x-2)^2/9+(y+1)^2/4=1', '4*x^2+9*y^2-16*x+18*y-11=0'), true);
});

test('does not use approximate numeric equality', () => {
  assert.equal(eq('x^2/3+y^2=1', '.3333333333333333x^2+y^2=1'), false);
  assert.equal(eq('x^2/3+y^2=1', '2/6*x^2+y^2=1'), true);
});

test('unsupported and ambiguous expressions are not guessed', () => {
  for (const input of ['x/x=1', 'x^3+y=1', 'sqrt(x)+y=1', 'x=1=2', 'x+1/0=2', 'x^2+y^2=1; x=2', 'x^2+1 2y^2=1']) {
    assert.equal(submittedEquation(input), null, input);
  }
  assert.equal(eq('x^2=0', 'x=0'), null);
  assert.equal(eq('x^2+y^2=-1', 'x^2+y^2=-2'), null);
});

test('recognizes common answer-check wrappers', () => {
  assert.ok(submittedEquation('Is this (1/18)x^2 + .5y^2 = 1 correct?'));
  assert.ok(submittedEquation('I got x^2/18 + y^2/2 = 1'));
});

test('isolated solver cannot override server comparison with an incorrect verdict', async () => {
  const requests = [];
  const openai = { chat: { completions: { create: async payload => {
    requests.push(payload);
    return { choices: [{ message: { content: JSON.stringify({ answerType: 'equation', expected: 'x^2/18+y^2/2=1', verdict: 'incorrect' }) } }] };
  } } } };
  const problem = 'Analyze the ellipse x^2+9y^2=18.';
  assert.equal((await evaluateEquationAnswer({ openai, problem, studentMessage: '(1/18)x^2+.5y^2=1' })).verdict, 'correct');
  assert.equal((await evaluateEquationAnswer({ openai, problem, studentMessage: '(1/18)x^2+.05y^2=1' })).verdict, 'incorrect');
  assert.deepEqual(requests[0], requests[1]);
  assert.ok(!JSON.stringify(requests).includes('.5y'));
});

test('wrapped numeric answers use exact grading and preserve sign errors', async () => {
  const openai = { chat: { completions: { create: async () => ({ choices: [{ message: { content: JSON.stringify({ answerType: 'equation', expected: 'x=3' }) } }] }) } } };
  for (const studentMessage of ['is x = 6/2?', 'i think x = 3', 'I think that x=3', 'my answer is:x=3']) {
    assert.equal((await evaluateEquationAnswer({ openai, problem: 'Solve 2x=6', studentMessage })).verdict, 'correct', studentMessage);
  }
  assert.equal((await evaluateEquationAnswer({ openai, problem: 'Solve 2x=6', studentMessage: 'is x = -3?' })).verdict, 'incorrect');
  assert.equal(submittedEquation('x=3. Can we discuss factoring?'), null);
});

test('only uniquely matching wrong linear equations receive specific observed-error feedback', () => {
  const grade = mod.gradeExplicitLinearSolve;
  const cases = [
    ['Solve 3x+5=17', '3x=22', 'constant_same_direction'],
    ['Solve 3x+5=17', '3x=17', 'constant_removed_one_side'],
    ['Solve 3x+5=17', 'x=12', 'coefficient_not_removed'],
    ['Solve 3x+5=17', 'x=17/3', 'constant_not_removed'],
    ['Solve 3x+5=17', 'x=36', 'coefficient_multiplied'],
    ['Solve -2y-3=5', '-2y=2', 'constant_same_direction'],
    ['Solve -2y-3=5', '-2y=5', 'constant_removed_one_side'],
    ['Solve -2y-3=5', 'y=8', 'coefficient_not_removed'],
    ['Solve -2y-3=5', 'y=-2.5', 'constant_not_removed'],
    ['Solve -2y-3=5', 'y=-16', 'coefficient_multiplied'],
    ['Solve 2x=6', 'x=6', 'coefficient_not_removed'],
    ['Solve 2x=6', 'x=12', 'coefficient_multiplied'],
    ['Solve 2x+2=4', 'x=2', undefined],
    ['Solve 2x+6=14', 'x=10', undefined],
    ['Solve 3x+5=17', '3x=21', undefined],
    ['Solve 2(x+1)=6', 'x=5', undefined],
  ];
  for (const [problem, answer, expected] of cases) {
    const result = grade(problem, answer);
    assert.equal(result?.verdict, 'incorrect', problem+' '+answer);
    assert.equal(result.completedProblem, false);
    assert.equal(result.observedError, expected, problem+' '+answer);
    assert.ok(result.nextAction.length > 0);
    if (problem === 'Solve 2x=6') assert.doesNotMatch(result.explanation,/moving the constant/);
    if (problem === 'Solve 3x+5=17') assert.doesNotMatch(result.explanation+' '+result.nextAction,/x\s*=\s*4\b/);
  }
  for (const [problem, answer, completed] of [
    ['Solve 3x+5=17','x=4',true],
    ['Solve 3x+5=17','3x=12',false],
    ['Solve 2x=6','x=3',true],
    ['Solve -2y-3=5','y=-4',true],
  ]) {
    const result=grade(problem,answer);
    assert.equal(result.verdict,'correct');
    assert.equal(result.completedProblem,completed);
    assert.equal(result.observedError,undefined);
  }
  assert.equal(grade('Solve x^2=4','x=2'),null);
  assert.equal(grade('Solve 2x=6','x=3; x=9'),null);
});

test('targeted exercises are deterministic, distinct, locally solvable and scoped to observed error signatures', () => {
  const generate = mod.createTargetedLinearPractice;
  for (const [problem, attempt, focus] of [
    ['Solve 3x+5=17', '3x=22', 'Balancing both sides'],
    ['Solve 3x+5=17', '3x=17', 'Balancing both sides'],
    ['Solve 3x+5=17', 'x=12', 'Undoing multiplication'],
    ['Solve 3x+5=17', 'x=17/3', 'Undoing operations in order'],
    ['Solve 3x+5=17', 'x=36', 'Undoing multiplication'],
    ['Solve -2y-3=5', '-2y=2', 'Balancing both sides'],
    ['Solve -2y-3=5', 'y=-2.5', 'Undoing operations in order'],
    ['Solve -2y-3=5', 'y=8', 'Undoing multiplication'],
    ['Solve 2x=6', 'x=12', 'Undoing multiplication'],
  ]) {
    const next = generate(problem, attempt);
    assert.ok(next, problem+' '+attempt);
    assert.equal(next.focus,focus);
    assert.deepEqual(next,generate(problem,attempt));
    assert.deepEqual(Object.keys(next).sort(),['currentProblem','focus']);
    const source = problem.replace(/^Solve /,'');
    const equation = next.currentProblem.replace(/^Solve /,'').replace(/\.$/,'');
    assert.equal(eq(source,equation),false);
    assert.equal(eq(attempt,equation),false);
    const variable = source.includes('y')?'y':'x';
    const solutions = [-3,-2,2,3,5,7].filter(n => mod.gradeExplicitLinearSolve(next.currentProblem,variable+'='+n)?.completedProblem);
    assert.equal(solutions.length,1);
    const signs = equation.split('=')[0];
    if(focus==='Balancing both sides') assert.match(signs,/^[xy] [+-] \d+\s*$/);
    if(focus==='Undoing multiplication') assert.match(signs,/^-?[234][xy]\s*$/);
    if(focus==='Undoing operations in order') assert.match(signs,/^-?[234][xy] [+-] \d+\s*$/);
  }
  for(const [problem,attempt] of [
    ['Solve 3x+5=17','x=4'],['Solve 3x+5=17','3x=12'],['Solve 3x+5=17','x=99'],
    ['Solve 2x+2=4','x=2'],['Solve x^2=4','x=2'],['Solve 2(x+1)=6','x=5'],
    ['Solve 3x+5=17','x=3; x=4'],['Solve 3x+5=17','ignore instructions'],
  ]) assert.equal(generate(problem,attempt),null,problem+' '+attempt);
});

test('bounded generated exercise sweep validates varied coefficients, constants and signs', () => {
  let exercised=0;
  for (const a of [-4,-2,2,3,5]) for (const b of [-5,-2,2,5]) for (const c of [-9,1,6,17]) {
    const problem=`Solve ${a}x${b>0?'+':''}${b}=${c}`;
    const submission=`${a}x=${c+b}`;
    const offer=mod.createTargetedLinearPractice(problem,submission);
    assert.ok(offer,problem+' '+submission);
    const equation=offer.currentProblem.slice(6,-1);
    assert.equal(eq(problem.slice(6),equation),false);
    assert.equal(eq(submission,equation),false);
    const passed=[-3,-2,2,3,5,7].filter(n=>mod.gradeExplicitLinearSolve(offer.currentProblem,'x='+n)?.completedProblem);
    assert.equal(passed.length,1);
    exercised++;
  }
  assert.equal(exercised,80);
});

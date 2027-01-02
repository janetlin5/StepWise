import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const expression = {};
new Function('exports', ts.transpileModule(fs.readFileSync('src/lib/answerExpression.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(expression);
const compiled = ts.transpileModule(fs.readFileSync('src/lib/answerCheckIntent.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', compiled)(mod.exports, () => expression);
const { hasAnswerCheckIntent, hasProposedNumericAnswer } = mod.exports;
const coordinateJs = ts.transpileModule(fs.readFileSync('src/lib/coordinateGrading.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const coordinates = {};
new Function('exports', coordinateJs)(coordinates);


test('short numeric verification questions include both intent and a submitted answer', () => {
  for (const text of ['Is the vertex (0, -2)?', 'Is the slope -6?', 'Is the radius of the circle 5?', 'Is the focus (2, −0.5)?', 'Is the directrix y = -2?', 'Is the probability .5?', String.raw`Is the vertex \(0, -2\)?`]) {
    assert.equal(hasAnswerCheckIntent(text), true, text);
    assert.equal(hasProposedNumericAnswer(text), true, text);
  }
});

test('problem references and questions without an answer do not become numeric answer checks', () => {
  for (const text of ['Is the problem 7 on this worksheet?', 'Is the question (3) about slopes?', 'Is the vertex above the focus?', 'What is the slope?', 'Is the slope -?', 'Is the vertex (x, y)?']) {
    assert.equal(hasProposedNumericAnswer(text), false, text);
    assert.equal(hasAnswerCheckIntent(text), false, text);
  }
});

test('existing answer-check phrases remain supported', () => {
  for (const text of ['Check my answer', 'I got x = 3', 'Is this right?', 'Can you verify my work?', 'My answer is 2', '(2, −1)', '(2, 1)']) {
    assert.equal(hasAnswerCheckIntent(text), true, text);
  }
});

// The client now routes through the shared classifier; an intent to check
// without a submitted answer must reach the API's clarification path.
const turn = {};
new Function('exports', 'require', ts.transpileModule(fs.readFileSync('src/lib/tutorTurnIntent.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText)(turn, name => {
  if (name === './answerCheckIntent') return mod.exports;
  if (name === './answerExpression') return expression;
  throw new Error('Unexpected runtime dependency: ' + name);
});
test('client routes short proposed answers and the API detects whether work was submitted', () => {
  const page = fs.readFileSync('src/app/demo/page.tsx', 'utf8');
  const route = fs.readFileSync('src/app/api/demo-help/route.ts', 'utf8');
  // Ensure both boundaries actually invoke the classifier rather than testing
  // a helper orphaned from the request flow.
  for (const [file, source] of [['page', page], ['route', route]]) {
    assert.match(source, /inferTutorTurnMode\s*\(/, file);
  }
  const source = ts.createSourceFile('route.ts', route, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'hasSubmittedAnswerSignal');
  assert.ok(declaration);
  const js = ts.transpileModule(declaration.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const gate = new Function('hasProposedNumericAnswer', 'isCoordinateCheck', js + '\nreturn hasSubmittedAnswerSignal;')(hasProposedNumericAnswer, coordinates.isCoordinateCheck);
  for (const text of ['Is the vertex (0, -2)?', 'Is the slope -6?', 'Is the directrix y = -2?', 'Is the probability .5?', 'is x = 6/2?', 'i think x = 3', 'I think that y = -1']) {
    assert.equal(turn.inferTutorTurnMode(text, false), 'check_work', text);
    assert.equal(gate(text), true, text);
  }
  assert.equal(turn.inferTutorTurnMode('Check my answer', true), 'check_work');
  assert.equal(gate('Check my answer'), false);
  for (const text of ['What is the slope?', 'Explain similar triangles', 'Do problem 2', 'I am confused about this answer', 'Is the vertex above the focus?', 'x = 3. Can we discuss factoring?']) {
    assert.equal(turn.inferTutorTurnMode(text, true), 'general', text);
  }
  assert.equal(turn.inferTutorTurnMode('x = 6/2', false), 'general');
  assert.equal(turn.inferTutorTurnMode('x = 6/2', true), 'check_work');
});

test('numeric answer framing is recognized without classifying a new problem as an answer', () => {
  for (const input of ['is x = 6/2?', 'i think x = 3', 'I think that y = -1']) assert.equal(hasAnswerCheckIntent(input), true, input);
  assert.equal(hasAnswerCheckIntent('x = 6/2', true), true);
  for (const input of ['x = 6/2', 'y = 2x + 3', 'x = 3. Can we discuss factoring?', 'what is x = 3?', 'x = ?']) assert.equal(hasAnswerCheckIntent(input), false, input);
});

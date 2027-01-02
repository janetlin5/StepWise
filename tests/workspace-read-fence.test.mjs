import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const exports = {};
new Function("exports", ts.transpileModule(fs.readFileSync("src/lib/workspaceReadFence.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(exports);
const { createWorkspaceReadFence } = exports;
test("late response cannot supersede a newer conversation; history remains independent", () => {
  const fence = createWorkspaceReadFence();
  const owns = () => true;
  const old = fence.begin("conversation", owns);
  const history = fence.begin("history", owns);
  const next = fence.begin("conversation", owns);
  assert.equal(old(), false);
  assert.equal(history(), true);
  assert.equal(next(), true);
  fence.invalidate("conversation");
  assert.equal(next(), false);
  assert.equal(history(), true);
});
test("logout, changed owner and teardown reject outstanding reads", () => {
  const fence = createWorkspaceReadFence();
  let owner = "a";
  const current = fence.begin("conversation", () => owner === "a");
  assert.equal(current(), true);
  owner = "b";
  assert.equal(current(), false);
  fence.invalidateAll();
  owner = "a";
  assert.equal(current(), false);
  const history = fence.begin("history", () => owner === "a");
  fence.invalidateAll();
  assert.equal(history(), false);
});
test("opening another chat clears thread-bound retry, image and mastery state", () => {
  const source = fs.readFileSync("src/app/demo/page.tsx", "utf8");
  const ast = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const functions = new Map();
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const reset = functions.get("resetConversationTransientState");
  const values = {};
  const setters = [...reset.matchAll(/\b(set[A-Z]\w+)\(/g)].map(match => match[1]);
  new Function(...setters, reset + "; resetConversationTransientState();")(...setters.map(name => value => { values[name] = value; }));
  assert.equal(values.setInterruptedRequest, null);
  assert.equal(values.setUploadedOriginalFileDataUrl, "");
  assert.deepEqual(values.setUploadedReadingViewDataUrls, []);
  assert.equal(values.setAttemptCount, 0);
  assert.equal(values.setIncorrectAttempts, 0);
  assert.equal(values.setVerifiedProblemComplete, false);
  assert.equal(values.setIndependentCheck, null);
  for (const name of ["loadConversation", "startNewConversation"])
    assert.match(functions.get(name), /resetConversationTransientState\(\)/);
  assert.equal(values.setLearningProfile, undefined);
  assert.equal(values.setInteractions, undefined);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const safety={};
new Function('exports',ts.transpileModule(fs.readFileSync('src/lib/studentSafety.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(safety);
const {hasExplicitDistress,containsDirectIdentifier}=safety;
test('explicit distress triggers a local safety response',()=>{
 for (const input of ["I want to die","I’m going to hurt myself","I plan to end my life","I am suicidal"]) assert.equal(hasExplicitDistress(input),true,input);
 for (const input of ["Find the die probability","I want to solve this equation","What does the word suicidal mean?",null]) assert.equal(hasExplicitDistress(input),false,String(input));
 assert.match(safety.DISTRESS_NOTICE,/trusted adult/);
});
test('text privacy guard rejects common direct identifiers in selected nested fields',()=>{
 for(const input of ['learner@example.com','SSN: 123-45-6789','my phone number is (555) 123-4567','student ID: ABC123',{problems:[{extractedText:'email learner@example.com'}]}]) assert.equal(containsDirectIdentifier(input),true);
 for(const input of ['Solve x^2 + 5x = 24','123 - 45 - 6789','student ID is x','What is the probability of rolling a 6?',null]) assert.equal(containsDirectIdentifier(input),false);
 assert.equal(containsDirectIdentifier(Array(10001).fill(null)),true);
});
test('route boundaries apply privacy and distress checks before model admission and persist generic names',()=>{
 const tutor=fs.readFileSync('src/app/api/demo-help/route.ts','utf8');
 const upload=fs.readFileSync('src/app/api/analyze-homework/route.ts','utf8');
 const feedback=fs.readFileSync('src/app/api/feedback/route.ts','utf8');
 const client=fs.readFileSync('src/app/demo/page.tsx','utf8');
 assert.ok(tutor.indexOf('hasExplicitDistress(studentMessage)')<tutor.indexOf('classifyStepwiseTopic({'));
 assert.ok(tutor.indexOf('containsDirectIdentifier(studentMessage')<tutor.indexOf('if (!paidAiAllowed'));
 assert.ok(upload.indexOf('containsDirectIdentifier(targetPrompt')<upload.indexOf('await prepareAtomicUsage('));
 assert.ok(feedback.indexOf('containsDirectIdentifier(message)')<feedback.indexOf('.from("feedback_events").insert'));
 assert.match(upload,/const fileName = UPLOAD_LABEL/);
 assert.match(tutor,/fileName: UPLOAD_LABEL/);
 assert.doesNotMatch(client,/fileName: file\.name/);
 assert.match(client,/hasExplicitDistress\(trimmedAttempt\)/);
});

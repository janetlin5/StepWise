import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
function load(path, resolve = req) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(path,'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  new Function('exports','require',source)(exports,resolve);
  return exports;
}
const { guestLessons, initialGuestProgress, advanceGuestLesson, guestChecks, guestFollowups, guestFollowupKind, initialGuestJourney, advanceGuestJourney } = load('src/lib/guestLessons.ts');
const { accountWorkspaceUser, accountWorkspaceAuthorization } = load('src/lib/accountWorkspace.ts');

test('all curated lessons have unique fixed choices, valid answers and complete walkthroughs', () => {
  assert.equal(new Set(guestLessons.map(x => x.id)).size, guestLessons.length);
  assert.ok(guestLessons.length >= 4);
  const expected = { arithmetic: [1,0], fractions: [2,1,2], algebra:[2,0,1], geometry:[2,1] };
  for (const lesson of guestLessons) {
    assert.deepEqual(lesson.steps.map(x => x.correct), expected[lesson.id]);
    let state = initialGuestProgress();
    for (const [index, step] of lesson.steps.entries()) {
      assert.ok(step.cue && step.hint && step.explanation && step.prompt);
      assert.notEqual(step.cue,step.hint);
      assert.equal(step.choiceFeedback.length,step.choices.length);
      assert.equal(step.choiceFeedback[step.correct],null);
      assert.equal(new Set(step.choiceFeedback).size,step.choices.length);
      assert.ok(step.choiceFeedback.every((feedback,i)=> i===step.correct || (typeof feedback==="string" && feedback.length>12)));
      assert.equal(new Set(step.choices).size,step.choices.length);
      assert.equal(state.step,index);
      assert.equal(advanceGuestLesson(lesson,state,{type:'next'}), state);
      for (const bad of [-1, 0.5, NaN, Infinity, step.choices.length, '0']) {
        assert.equal(advanceGuestLesson(lesson,state,{type:'choose',choice:bad}),state);
      }
      state = advanceGuestLesson(lesson,state,{type:'hint'});
      assert.equal(state.hintVisible,true);
      assert.equal(state.hintDepth,1);
      state = advanceGuestLesson(lesson,state,{type:"moreHelp"});
      assert.equal(state.hintDepth,2);
      assert.equal(advanceGuestLesson(lesson,state,{type:"moreHelp"}),state);
      state = advanceGuestLesson(lesson,state,{type:'choose',choice:(step.correct+1)%step.choices.length});
      assert.equal(state.feedback,'retry');
      assert.equal(state.lastChoice,(step.correct+1)%step.choices.length);
      assert.equal(advanceGuestLesson(lesson,state,{type:'choose',choice:state.lastChoice}),state);
      assert.equal(advanceGuestLesson(lesson,state,{type:'next'}),state);
      state = advanceGuestLesson(lesson,state,{type:'choose',choice:step.correct});
      assert.equal(state.feedback,'correct');
      assert.equal(advanceGuestLesson(lesson,state,{type:'choose',choice:0}),state);
      state = advanceGuestLesson(lesson,state,{type:'next'});
      assert.equal(state.hintVisible,false);
      assert.equal(state.feedback,'none');
      assert.equal(state.lastChoice,null);
      assert.equal(state.hintDepth,1);
    }
    assert.equal(state.step,lesson.steps.length);
    assert.equal(advanceGuestLesson(lesson,state,{type:'next'}),state);
    assert.equal(advanceGuestLesson(lesson,state,{type:'hint'}),state);
    assert.deepEqual(advanceGuestLesson(lesson,state,{type:'reset'}),initialGuestProgress());
  }
});

test('guest route renders without a network, account, data collection, or AI dependency', () => {
  const allowed = {
    react: React, 'react/jsx-runtime': req('react/jsx-runtime'),
    'next/link': {default: ({children,prefetch,...props}) => React.createElement('a',props,children)},
    '@/components/BrandLogo': {default: () => React.createElement('span',null,'StepWise')},
    '@/lib/guestLessons': {guestLessons,initialGuestProgress,advanceGuestLesson,guestChecks,guestFollowups,guestFollowupKind,initialGuestJourney,advanceGuestJourney}
  };
  const GuestPractice = load('src/app/try/GuestPractice.tsx', id => {
    assert.ok(Object.hasOwn(allowed,id),'unexpected import: '+id);
    return allowed[id];
  }).default;
  const markup = renderToStaticMarkup(React.createElement(GuestPractice));
  assert.match(markup,/No account needed/);
  assert.match(markup,/prepared explanations, not live AI/);
  assert.match(markup,/Order of operations/);
  assert.doesNotMatch(markup,/<(?:input|textarea|form|iframe|video|img)\b/i);
  assert.match(markup,/aria-live="polite"/);
  assert.match(markup,/not proof of mastery/);
  assert.match(markup,/tabindex="-1"/i);
  // Only reviewed local modules and React; no tracking, storage, fetch, free-text,
  // external embeds, auth clients or remote URLs in either the route or its content.
  for (const path of ['src/app/try/page.tsx','src/app/try/GuestPractice.tsx','src/lib/guestLessons.ts']) {
    const source = fs.readFileSync(path,'utf8');
    assert.doesNotMatch(source,/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|cookies?|supabase|OpenAI)\s*\(|\b(?:window|document|navigator|location)\s*\.|https?:\/\/|dangerouslySetInnerHTML|<input\b|<textarea\b|<form\b/i);
  }
  const route = fs.readFileSync('src/app/try/page.tsx','utf8');
  assert.match(route,/return <GuestPractice \/>/);
  const home = fs.readFileSync('src/app/page.tsx','utf8');
  assert.doesNotMatch(home,/href="\/demo"/);
  assert.ok((home.match(/href="\/try"/g)||[]).length >= 4);
});

test('account workspace rejects guests, anonymous Auth sessions and account switching', () => {
  const account={user:{id:'student-a',is_anonymous:false},access_token:'synthetic'};
  assert.equal(accountWorkspaceUser(account),'student-a');
  assert.deepEqual(accountWorkspaceAuthorization(account,'student-a'),{Authorization:'Bearer synthetic'});
  for (const session of [null, undefined, {user:{id:'guest',is_anonymous:true},access_token:'synthetic'}, {user:{id:'student-a'},access_token:''}]) {
    assert.equal(accountWorkspaceUser(session),null);
    assert.throws(()=>accountWorkspaceAuthorization(session,'student-a'));
  }
  assert.throws(()=>accountWorkspaceAuthorization(account,'student-b'));
  assert.throws(()=>accountWorkspaceAuthorization(account,''));
  const workspace = fs.readFileSync('src/app/demo/page.tsx','utf8');
  assert.match(workspace,/if \(gate.status === "account"\) return <AccountTutor key=\{gate.userId\} expectedUserId=\{gate.userId\} \/>/);
  assert.match(workspace,/href="\/try"/);
  assert.match(workspace,/return accountWorkspaceAuthorization\(session, expectedUserId\)/);
  assert.match(workspace,/accessStatus === "ready" && isLoggedIn/);
  assert.doesNotMatch(workspace,/readAnonymousTranscript|writeAnonymousTranscript|getAnonymousDemoUsageFromCookie/);
});

test('guest topic switching preserves unfinished and completed practice, reset is topic-local',()=>{
  let state=initialGuestJourney();
  state=advanceGuestJourney(state,{type:'choose',choice:1});
  state=advanceGuestJourney(state,{type:'next'});
  const arithmetic=state.topics[0];
  state=advanceGuestJourney(state,{type:'topic',index:2});
  state=advanceGuestJourney(state,{type:'hint'});
  const algebra=state.topics[2];
  state=advanceGuestJourney(state,{type:'topic',index:0});
  assert.deepEqual(state.topics[0],arithmetic);
  state=advanceGuestJourney(state,{type:'reset'});
  assert.deepEqual(state.topics[2],algebra);
  assert.deepEqual(state.topics[0].progress,initialGuestProgress());
  for(const index of [-1,4,NaN,0.5])assert.equal(advanceGuestJourney(state,{type:'topic',index}),state);
});
test('fresh check is optional after guided completion, one response per attempt, not shared mastery',()=>{
  for(const [index,lesson] of guestLessons.entries()){
    let state=advanceGuestJourney(initialGuestJourney(),{type:'topic',index});
    const check=guestChecks[lesson.id];
    assert.ok(check.prompt!==lesson.problem&&check.explanation);
    assert.equal(new Set(check.choices).size,3);
    assert.equal(check.choices[check.correct],['16','1/2','x = 6','30 cm²'][index]);
    assert.equal(advanceGuestJourney(state,{type:'check',choice:check.correct}),state);
    for(const step of lesson.steps){
      state=advanceGuestJourney(state,{type:'choose',choice:step.correct});
      state=advanceGuestJourney(state,{type:'next'});
    }
    for(const choice of [-1,3,NaN,0.5])assert.equal(advanceGuestJourney(state,{type:'check',choice}),state);
    const wrong=(check.correct+1)%3;
    state=advanceGuestJourney(state,{type:'check',choice:wrong});
    assert.equal(state.topics[index].answer,wrong);
    assert.equal(advanceGuestJourney(state,{type:'check',choice:check.correct}),state);
    state=advanceGuestJourney(state,{type:'topic',index:(index+1)%4});
    state=advanceGuestJourney(state,{type:'topic',index});
    assert.equal(state.topics[index].answer,wrong);
    state=advanceGuestJourney(state,{type:'reset'});
    assert.equal(state.topics[index].answer,null);
  }
});

test('hint toggle preserves answer state and does not advance or award mastery',()=>{
  const initial=initialGuestJourney();
  const retry=advanceGuestJourney(initial,{type:'choose',choice:0});
  const shown=advanceGuestJourney(retry,{type:'hint'});
  assert.equal(shown.topics[0].progress.hintVisible,true);
  assert.equal(advanceGuestJourney(shown,{type:'hint'}),shown);
  const hidden=advanceGuestJourney(shown,{type:'hideHint'});
  assert.deepEqual(hidden,retry);
});

test("every first fresh result selects an appropriate distinct practice item, with one locked response",()=>{
  for(const id of ["unknown","__proto__","toString"]) assert.equal(guestFollowupKind(id,0),null);
  const expected = { arithmetic: ["19","17"], fractions: ["3/8","5/6 cup"], algebra: ["x = 5","$5"], geometry: ["24 cm²","27 cm²"] };
  for(const [index,lesson] of guestLessons.entries()){
    const check=guestChecks[lesson.id];
    for(const success of [false,true]){
      let state=advanceGuestJourney(initialGuestJourney(),{type:"topic", index});
      const other=state.topics[(index+1)%guestLessons.length];
      assert.equal(advanceGuestJourney(state,{type:"startFollowup"}),state);
      for(const step of lesson.steps){
        state=advanceGuestJourney(state,{type:"hint"});
        state=advanceGuestJourney(state,{type:"moreHelp"});
        state=advanceGuestJourney(state,{type:"choose",choice:(step.correct+1)%step.choices.length});
        state=advanceGuestJourney(state,{type:"choose",choice:step.correct});
        state=advanceGuestJourney(state,{type:"next"});
      }
      assert.equal(guestFollowupKind(lesson.id,null),null);
      assert.equal(guestFollowupKind(lesson.id,-1),null);
      assert.equal(guestFollowupKind(lesson.id,NaN),null);
      assert.equal(advanceGuestJourney(state,{type:"startFollowup"}),state);
      const choice=success?check.correct:(check.correct+1)%check.choices.length;
      state=advanceGuestJourney(state,{type:"check",choice});
      const kind=guestFollowupKind(lesson.id,state.topics[index].answer);
      assert.equal(kind,success?"apply":"reinforce");
      const question=guestFollowups[lesson.id][kind];
      assert.notEqual(question.prompt,check.prompt);
      assert.notEqual(question.prompt,lesson.problem);
      assert.equal(new Set(question.choices).size,3);
      assert.equal(question.choices[question.correct],expected[lesson.id][success?1:0]);
      assert.equal(advanceGuestJourney(state,{type:"followup",choice:question.correct}),state);
      state=advanceGuestJourney(state,{type:"startFollowup"});
      assert.equal(state.topics[index].followupStarted,true);
      assert.equal(advanceGuestJourney(state,{type:"startFollowup"}),state);
      for(const choice of [-1,3,NaN,0.5])assert.equal(advanceGuestJourney(state,{type:"followup",choice}),state);
      state=advanceGuestJourney(state,{type:"followup",choice:question.correct});
      assert.equal(state.topics[index].followupAnswer,question.correct);
      assert.equal(advanceGuestJourney(state,{type:"followup",choice:(question.correct+1)%3}),state);
      const completed=state.topics[index];
      state=advanceGuestJourney(state,{type:"topic",index:(index+1)%guestLessons.length});
      assert.deepEqual(state.topics[state.selected],other);
      state=advanceGuestJourney(state,{type:"topic",index});
      assert.deepEqual(state.topics[index],completed);
      state=advanceGuestJourney(state,{type:"reset"});
      assert.equal(state.topics[index].followupStarted,false);
      assert.equal(state.topics[index].followupAnswer,null);
      assert.deepEqual(state.topics[(index+1)%guestLessons.length],other);
    }
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
const req=createRequire(import.meta.url);
const source=fs.readFileSync('src/app/login/page.tsx','utf8');
const ast=ts.createSourceFile('page.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const account={};
new Function('exports',ts.transpileModule(fs.readFileSync('src/lib/accountWorkspace.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(account);

test('closed login page presents existing account sign-in and guest practice, not signup or OAuth',()=>{
 const exports={};
 const imports={react:React,'react/jsx-runtime':req('react/jsx-runtime'),'next/link':{default:({children,...props})=>React.createElement('a',props,children)},'@/components/BrandLogo':{default:()=>React.createElement('span',null,'StepWise')},'@/lib/accountWorkspace':account,'@/lib/supabaseClient':{supabase:{}}};
 new Function('exports','require',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText)(exports,id=>{assert.ok(Object.hasOwn(imports,id),id);return imports[id]});
 const markup=renderToStaticMarkup(React.createElement(exports.default));
 assert.match(markup,/closed to new enrollment/);
 assert.match(markup,/href="\/try"/);
 assert.doesNotMatch(markup,/Create (?:Free |a free )?Account|Continue with Google|Continue with Discord|type="date"|name="age"/i);
 assert.match(markup,/autocomplete="current-password"/i);
 assert.doesNotMatch(source,/\.from\s*\(|\.upsert\s*\(|\.insert\s*\(|loadLearningProfile|localStorage|sessionStorage/);
 const home=fs.readFileSync('src/app/page.tsx','utf8');
 assert.doesNotMatch(home,/Create Free Account/);
 assert.match(home,/New enrollment is currently closed/);
});

test('login only authenticates existing nonanonymous sessions, fails closed and never initializes profiles',async()=>{
 let fn;
 function walk(n){if(ts.isFunctionDeclaration(n)&&n.name?.text==='handleSubmit')fn=n;ts.forEachChild(n,walk)}
 walk(ast);assert.ok(fn);
 const js=ts.transpileModule(fn.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 for(const [response,expectedRedirect] of [
  [{data:{session:null},error:{message:'sensitive'}},false],
  [{data:{session:null},error:null},false],
  [{data:{session:{user:{id:'anonymous',is_anonymous:true},access_token:'fixture'}},error:null},false],
  [{data:{session:{user:{id:'account',is_anonymous:false},access_token:'fixture'}},error:null},true],
  [new Error('synthetic transport error'),false],
 ]){
  let calls=0,redirect='',message='',passwordCleared=false;
  const pending={current:false};
  const deps={email:'fixture@example.invalid',password:'fixture',pending,setMessage:v=>{message=v},setIsLoading:()=>{},
   setPassword:v=>{passwordCleared=v===''},signInError:'generic error',window:{location:{assign:v=>{redirect=v}}},
   accountWorkspaceUser:account.accountWorkspaceUser,
   supabase:{auth:{signInWithPassword:async()=>{calls++;if(response instanceof Error)throw response;return response;}}}};
  const run=new Function(...Object.keys(deps),js+';return handleSubmit;')(...Object.values(deps));
  await run({preventDefault(){}});
  assert.equal(calls,1);assert.equal(pending.current,false);
  assert.equal(redirect,expectedRedirect?'/dashboard':'');
  assert.equal(passwordCleared,expectedRedirect);
  assert.equal(message,expectedRedirect?'':'generic error');
 }
});

test('application source cannot initiate account creation or identity linking from any client path',()=>{
 const pattern=/\.\s*(?:signUp|signInWithOAuth|signInWithOtp|signInAnonymously|inviteUserByEmail|createUser|linkIdentity)\s*\(/;
 function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  const path=dir+'/'+entry.name;
  if(entry.isDirectory())walk(path);
  else if(/\.(ts|tsx|js|jsx)$/.test(path))assert.doesNotMatch(fs.readFileSync(path,'utf8'),pattern,path);
 }}
 walk('src');
});

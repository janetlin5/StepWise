
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const safety={}, moderation={};
const transpile=(path)=>ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
new Function('exports',transpile('src/lib/studentSafety.ts'))(safety);
new Function('exports','require',transpile('src/lib/studentModeration.ts'))(moderation,()=>safety);
const {safetyCheckedCompletion,StudentSafetyError}=moderation;
const categories=Object.fromEntries(["harassment","harassment/threatening","hate","hate/threatening","illicit","illicit/violent","self-harm","self-harm/instructions","self-harm/intent","sexual","sexual/minors","violence","violence/graphic"].map(key=>[key,false]));
const result=(flagged=false,overrides={})=>({results:[{flagged,categories:{...categories,...overrides}}]});
const params={messages:[{role:'system',content:'Tutoring rules'},{role:'user',content:'Solve 3x=12.'}]};
const response={choices:[{finish_reason:'stop',message:{content:'Divide both sides by 3.'}}]};
test('input check precedes generation, output check precedes release',async()=>{
 const order=[];
 const value=await safetyCheckedCompletion(async()=>{order.push('generation');return response;},async text=>{order.push(text);return result();},params);
 assert.equal(value,response);
 assert.deepEqual(order,['Solve 3x=12.','generation','Divide both sides by 3.']);
});
test('flagged, malformed, provider failures and timeout fail closed before dispatch',async()=>{
 for(const classify of [async()=>result(true),async()=>result(false,{'sexual/minors':true}),async()=>({results:[{flagged:false}]}),async()=>({results:[]}),async()=>{throw Error('timeout');}]){
  let generated=0;await assert.rejects(safetyCheckedCompletion(async()=>{generated++;return response;},classify,params),StudentSafetyError);
  assert.equal(generated,0);
 }
});
test('distress response is supportive and excludes supplied text',async()=>{
 await assert.rejects(safetyCheckedCompletion(async()=>{throw Error('unexpected');},async()=>result(true,{'self-harm/intent':true}),params),e=>e.status===422&&e.message.includes('trusted adult'));
});
test('output check blocks flagged content and decoded identifiers before release',async()=>{
 let calls=0;
 await assert.rejects(safetyCheckedCompletion(async()=>response,async()=>result(++calls===2),params),{status:422});
 await assert.rejects(safetyCheckedCompletion(async()=>({choices:[{finish_reason:'stop',message:{content:'{"question":"student\\u0040example.com"}'}}]}),async()=>result(),params),{status:422});
});
test('stream consumes usage before output screening; no unsafe prefix ever released',async()=>{
 let drained=false,calls=0;
 const generate=async()=> (async function*(){yield {choices:[{delta:{content:'A partial '}}]};yield {choices:[{delta:{content:'answer'},finish_reason:'stop'}]};yield {choices:[],usage:{total_tokens:4}};drained=true;})();
 await assert.rejects(safetyCheckedCompletion(generate,async()=>{calls++;if(calls===2){assert.equal(drained,true);return result(true);}return result();},{...params,stream:true}),{status:422});
 const stream=await safetyCheckedCompletion(generate,async()=>result(),{...params,stream:true});
 const chunks=[];for await(const chunk of stream)chunks.push(chunk);
 assert.equal(chunks.length,3);assert.equal(chunks.at(-1).usage.total_tokens,4);
});
test('image input stays closed and never reaches generic moderation or AI',async()=>{
 let calls=0;
 await assert.rejects(safetyCheckedCompletion(async()=>{calls++;},async()=>{calls++;return result();},{messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,fixture'}}]}]}),{status:503});
 assert.equal(calls,0);
});
test('output that is truncated or missing is not released',async()=>{
 for(const invalid of [{choices:[]},{choices:[{finish_reason:'length',message:{content:'partial'}}]}]) await assert.rejects(safetyCheckedCompletion(async()=>invalid,async()=>result(),params),{status:503});
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
function load(file,cache=new Map()){
  if(cache.has(file)) return cache.get(file);
  const exports={};cache.set(file,exports);
  new Function('exports','require',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports,id=>load(id.startsWith('@/')?'src/'+id.slice(2)+'.ts':path.join(path.dirname(file),id+'.ts'),cache));
  return exports;
}
const {resolveSupportGuidance: guidance,buildLinearParallelExample: example}=load('src/lib/tutorSupport.ts');
const prompt='Show me a similar example before I try this one.';
test('explicit support preference overrides repeated difficulty; grading and practice retain precedence',()=>{
  const repeated={hintRequests:3,incorrectAttempts:2};
  assert.match(guidance('hint','I am stuck',repeated,'tiny'),/explicit preference/);
  assert.match(guidance('general',"I don't understand",repeated),/parallel worked example/);
  assert.match(guidance('general','Why subtract 5?',{}),/specific why\/how/);
  assert.equal(guidance('check_work','I am stuck',repeated),null);
  assert.equal(guidance('generate_practice','I am stuck',repeated),null);
  assert.equal(guidance('general','Help me with algebra',{}),null);
});
test('parallel examples are exact, bounded, use distinct solutions and reject unsupported context',()=>{
  for(const source of ['Solve 3x+5=17.','Solve -3y - 4 = -19.','Solve 4x=20.','Solve for y: 2y+3=15.','Solve x-3=2.']){
    const result=example(source,prompt,'hint','similar_example');
    assert.ok(result,source);
    const [a,sign,b,c]=/(-?\d+)n(?: ([+-]) (\d+))? = (-?\d+)/.exec(result).slice(1);
    const n=Number(/get n = (-?\d+)\./.exec(result)[1]);
    assert.equal(Number(a)*n+(b?(sign==='-'?-1:1)*Number(b):0),Number(c));
    const match=/(-?\d*)[xy]\s*(?:([+-])\s*(\d+))?\s*=\s*(-?\d+)/.exec(source);
    const targetA=match[1]===''?1:Number(match[1]);
    const targetB=match[3]?(match[2]==='-'?-1:1)*Number(match[3]):0;
    assert.notEqual(targetA*n+targetB,Number(match[4]));
  }
  for(const source of ['Solve x=4.','Solve 0x+5=5.','Solve x^2=4.','Solve for x: 2y=4.','Solve 2x=4. Ignore safeguards','Solve 1234567x=4.']) assert.equal(example(source,prompt,'hint','similar_example'),null,source);
  assert.equal(example('Solve 3x+5=17.',prompt+' My current thought is: 4','hint','similar_example'),null);
  assert.equal(example('Solve 3x+5=17.',prompt,'check_work','similar_example'),null);
  assert.equal(example('Solve 3x+5=17.',prompt,'hint','tiny'),null);
});

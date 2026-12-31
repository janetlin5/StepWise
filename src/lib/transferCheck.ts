// Server-only, versioned contextual assessment. No model or student text persistence.
import {createHash,randomInt} from "node:crypto";
import {originalModelMatches} from "./equationGrading";
import type {ReviewAnchor} from "./masteryEvidence";
export const TRANSFER_VERSION="linear-transfer-v1";
export const TRANSFER_PENDING="independent_linear_transfer_pending_v1";
export const TRANSFER_SETTLED="independent_linear_transfer_settled_v1";
export const VARIANTS=1_000_000;
export type TransferItem={prompt:string;unit:string;model:string;answer:number};
export type TransferResult={modelCorrect:boolean;answerCorrect:boolean};
export type TransferSummary={status:"not_ready"|"available"|"pending"|"completed"|"unavailable";modelScore?:number;answerScore?:number};
export const eligibleTransferAnchor=(anchors:ReviewAnchor[],now=Date.now())=>anchors.find(a=>a.family==="two_step"&&a.kind==="retention"&&a.dueAt>now);
export function transferId(owner:string,anchor:string){
  const h=createHash("sha256").update(JSON.stringify([TRANSFER_VERSION,owner.toLowerCase(),anchor.toLowerCase()])).digest("hex").slice(0,32);
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20)}`;
}
export function newTransferVariant(previous?:number):number|null {
  const old=previous===undefined?null:transferItems(previous);
  for(let i=0;i<16;i++){
    const variant=randomInt(0,VARIANTS), next=transferItems(variant);
    if(next&&(!old||next.every(q=>old.every(p=>p.prompt!==q.prompt))))return variant;
  }
  return null;
}
export function transferItems(variant:number):TransferItem[]|null{
  if(!Number.isInteger(variant)||variant<0||variant>=VARIANTS)return null;
  const two=Math.floor(variant/2)%4,one=Math.floor(variant/8)%4;
  const a=2+Math.floor(variant/32)%7,b=3+Math.floor(variant/224)%11,r=4+Math.floor(variant/2464)%12;
  let count=3+Math.floor(variant/29568)%9;const change=2+Math.floor(variant/19)%9;
  let complex:TransferItem;
  if(two===0)complex={prompt:`A craft club pays a $${b} setup fee plus $${a} for each kit. The total is $${a*r+b}. How many kits did the club buy?`,unit:"kits",model:`${a}x+${b}=${a*r+b}`,answer:r};
  else if(two===1)complex={prompt:`There are ${a} boxes with the same number of pencils in each. After ${b} pencils are taken out of the combined supply, ${a*r-b} pencils remain. How many pencils were originally in each box?`,unit:"pencils per box",model:`${a}x-${b}=${a*r-b}`,answer:r};
  else if(two===2)complex={prompt:`A walker first travels ${b} meters, then takes ${a} equal-length laps. The total distance is ${a*r+b} meters. How long is each lap?`,unit:"meters",model:`${a}x+${b}=${a*r+b}`,answer:r};
  else complex={prompt:`A game starts with ${b} points. Each of ${a} rounds earns the same number of points. After the rounds, the player has ${a*r+b} points. How many points are earned per round?`,unit:"points per round",model:`${a}x+${b}=${a*r+b}`,answer:r};
  // Keep the subtraction context physically meaningful for every variant.
  if(two===1&&a*r<=b){const rr=b+1;complex={prompt:`There are ${a} boxes with the same number of pencils in each. After ${b} pencils are taken out of the combined supply, ${a*rr-b} pencils remain. How many pencils were originally in each box?`,unit:"pencils per box",model:`${a}x-${b}=${a*rr-b}`,answer:rr};}
  // Avoid identical numeric answers across the two contexts.
  if((one===1?count+change:one===3?a*count:count)===complex.answer)count++;
  let simple:TransferItem;
  if(one===0)simple={prompt:`A shelf contains some books. After ${change} more are added, it holds ${count+change} books. How many books were there before?`,unit:"books",model:`x+${change}=${count+change}`,answer:count};
  else if(one===1)simple={prompt:`A bag holds some marbles. After ${change} are removed, ${count} remain. How many were in the bag at first?`,unit:"marbles",model:`x-${change}=${count}`,answer:count+change};
  else if(one===2)simple={prompt:`There are ${a} trays with the same number of seedlings on each, ${a*count} seedlings in total. How many are on one tray?`,unit:"seedlings per tray",model:`${a}x=${a*count}`,answer:count};
  else simple={prompt:`A ribbon is cut into ${a} equal pieces, each ${count} centimeters long. What was the length of the original ribbon?`,unit:"centimeters",model:`x/${a}=${count}`,answer:a*count};
  return variant%2===0?[simple,complex]:[complex,simple];
}
export function scoreTransfer(items:TransferItem[],responses:unknown):TransferResult[]|null{
  if(items.length!==2||!Array.isArray(responses)||responses.length!==2)return null;
  const results:TransferResult[]=[];
  for(let i=0;i<2;i++){
    const response=responses[i];
    if(!response||typeof response.model!=="string"||typeof response.answer!=="string"||
       response.model.length>160||response.answer.length>32||!response.model.trim()||!response.answer.trim())return null;
    const modelCorrect=originalModelMatches(items[i].model,response.model);
    const value=response.answer.trim().match(/^(?:x\s*=\s*)?([+-]?\d{1,5}(?:\.0{1,5})?)$/i);
    if(modelCorrect===null||!value)return null;
    results.push({modelCorrect,answerCorrect:Number(value[1])===items[i].answer});
  }
  return results;
}
export function validTransferResults(value:unknown):value is TransferResult[]{
  return Array.isArray(value)&&value.length===2&&value.every(v=>v&&Object.keys(v).length===2&&typeof v.modelCorrect==="boolean"&&typeof v.answerCorrect==="boolean");
}
export function transferScores(results:TransferResult[]){
  return {modelScore:results.filter(r=>r.modelCorrect).length,answerScore:results.filter(r=>r.answerCorrect).length};
}

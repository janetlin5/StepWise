import test from "node:test";
import assert from "node:assert/strict";
import { verifiedEnrollmentClaims } from "../tools/enrollment-auth.mjs";
const now=1800000000;
const sub="00000000-0000-4000-8000-000000000001", session_id="00000000-0000-4000-8000-000000000002";
const claims={iss:"https://qupjydslpcwzxherpvbf.supabase.co/auth/v1",aud:"authenticated",role:"authenticated",is_anonymous:false,sub,session_id,aal:"aal2",iat:now-10,exp:now+60,amr:[{method:"totp",timestamp:now-10}]};
const token=(override={})=>["e30",Buffer.from(JSON.stringify({...claims,...override})).toString("base64url"),"synthetic"].join(".");
const run=(override={}, opts={})=>verifiedEnrollmentClaims({token:token(override),publishableKey:"sb_publishable_synthetic",clock:()=>now*1000,fetchAuth:async()=>({ok:true,json:async()=>({id:sub,is_anonymous:false,email:"never-return@example.invalid"})}),...opts});
test("verified staging operator claims are minimal and server-confirmed",async()=>{
 let called=0;
 const t=token();
 const actual=await run({}, {fetchAuth:async(url,options)=>{
  called++;assert.equal(url,claims.iss+"/user");assert.equal(options.redirect,"error");assert.equal(options.headers.Authorization,"Bearer "+t);
  return {ok:true,json:async()=>({id:sub,is_anonymous:false,email:"never-return@example.invalid"})};
 }});
 assert.equal(called,1);assert.deepEqual(actual,{sub,session_id,aal:"aal2"});
});
for(const [name,override] of Object.entries({
 "production issuer":{iss:"https://bxtubgadqbairjkainja.supabase.co/auth/v1"},
 "anonymous":{is_anonymous:true},"service role":{role:"service_role"},"wrong audience":{aud:"anon"},
 "expired":{exp:now},"future timestamp":{iat:now+1},"future not-before":{nbf:now+1},
 "MFA metadata forgery":{aal:"aal1",user_metadata:{aal:"aal2"}},
 "stale MFA":{amr:[{method:"totp",timestamp:now-301}]},"missing session":{session_id:null},
 "no TOTP":{amr:[{method:"recovery",timestamp:now-1}]}
})) test("reject "+name,async()=>{await assert.rejects(run(override,{fetchAuth:()=>assert.fail("invalid claims reached Auth")}),/denied/)});
test("forged JWT denied by Auth, generic error",async()=>{await assert.rejects(run({}, {fetchAuth:async()=>({ok:false,status:401})}),/denied/)});
test("cross-account response denied",async()=>{await assert.rejects(run({}, {fetchAuth:async()=>({ok:true,json:async()=>({id:session_id,is_anonymous:false})})}),/denied/)});
test("Auth unavailable fails closed",async()=>{await assert.rejects(run({}, {fetchAuth:async()=>{throw new Error("secret transport detail")}}),/^Error: Enrollment session verification denied$/)});
test("no secret API key",async()=>{await assert.rejects(run({}, {publishableKey:"sb_secret_test"}),/denied/)});
test("learner AAL1 only with explicit learner mode",async()=>{assert.deepEqual(await run({aal:"aal1",amr:[]},{operator:false}),{sub,session_id,aal:"aal1"})});

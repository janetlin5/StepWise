import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { runOperatorMfa, STAGING_ORIGIN, stagingAuthFetch } from "../tools/operator-mfa-core.mjs";
import { verifiedEnrollmentClaims } from "../tools/enrollment-auth.mjs";

// Real pinned SDK, simulated Auth HTTP only. Never contacts hosted staging.
test("pinned SDK completes TOTP setup protocol, confirms AAL2, and revokes local session",async()=>{
 const uid="00000000-0000-4000-8000-000000000011", sid="00000000-0000-4000-8000-000000000012", fid="00000000-0000-4000-8000-000000000013";
 const key="sb_publishable_synthetic_test_key", now=Math.floor(Date.now()/1000);
 const token=aal=>["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",Buffer.from(JSON.stringify({
  iss:STAGING_ORIGIN+"/auth/v1",aud:"authenticated",role:"authenticated",sub:uid,session_id:sid,
  is_anonymous:false,aal,iat:now,exp:now+3600,amr:[{method:"password",timestamp:now},...(aal==="aal2"?[{method:"totp",timestamp:now}]:[])]
 })).toString("base64url"),"synthetic"].join(".");
 let verified=false, enrolled=false;
 const user=()=>({id:uid,is_anonymous:false,aud:"authenticated",role:"authenticated",created_at:new Date().toISOString(),
  app_metadata:{provider:"email"},user_metadata:{},factors:enrolled?[{id:fid,factor_type:"totp",status:verified?"verified":"unverified"}]:[]});
 const session=aal=>({access_token:token(aal),refresh_token:"synthetic-refresh",expires_in:3600,token_type:"bearer",user:user()});
 const calls=[];
 const fakeFetch=async(input,init={})=>{
  const url=new URL(input instanceof Request?input.url:input);
  assert.equal(url.origin,STAGING_ORIGIN);
  const method=init.method??"GET";calls.push(method+" "+url.pathname);
  const json=data=>new Response(JSON.stringify(data),{status:200,headers:{"Content-Type":"application/json"}});
  if(url.pathname==="/auth/v1/token"){
   assert.equal(url.searchParams.get("grant_type"),"password");
   return json(session("aal1"));
  }
  if(url.pathname==="/auth/v1/user")return json(user());
  if(url.pathname==="/auth/v1/factors"){
   enrolled=true;return json({id:fid,type:"totp",totp:{secret:"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",qr_code:"<svg/>"}});
  }
  if(url.pathname.endsWith("/challenge"))return json({id:"synthetic-challenge",expires_at:now+60});
  if(url.pathname.endsWith("/verify")){
   assert.equal(JSON.parse(init.body).code,"123456");verified=true;
   return json(session("aal2"));
  }
  if(url.pathname==="/auth/v1/logout"){assert.equal(url.searchParams.get("scope"),"local");return new Response(null,{status:204});}
  throw new Error("unexpected synthetic endpoint");
 };
 const client=createClient(STAGING_ORIGIN,key,{global:{fetch:stagingAuthFetch(fakeFetch)},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false}});
 const out=await runOperatorMfa({auth:client.auth,publishableKey:key,expectedUserId:uid,email:"test@example.invalid",password:"synthetic",
  confirmEnroll:async()=>true,showEnrollmentSecret:async()=>{},readCode:async()=>"123456",
  verifyClaims:args=>verifiedEnrollmentClaims({...args,fetchAuth:fakeFetch})});
 assert.equal(out.freshAal2,true);assert.equal(out.localLogout,true);
 assert.ok(calls.includes("POST /auth/v1/factors"));
 assert.ok(calls.includes("POST /auth/v1/factors/"+fid+"/verify"));
 assert.ok(calls.includes("POST /auth/v1/logout"));
 assert.equal((await client.auth.getSession()).data.session,null);
});

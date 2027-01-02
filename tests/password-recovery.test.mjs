import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
function load(path, dependency = require) {
  const exports = {};
  new Function("exports","require",ts.transpileModule(fs.readFileSync(path,"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText)(exports,dependency);
  return exports;
}
const r=load("src/lib/passwordRecovery.ts");
const d=load("src/lib/deploymentIsolation.ts");
const email="fixture@example.invalid", pass="synthetic-password-longer", uid="00000000-0000-4000-8000-000000000011", fid="00000000-0000-4000-8000-000000000012";
const factor={id:fid,factor_type:"totp",status:"verified"};
const user={id:uid,is_anonymous:false,email};
function fake(factors=[]){
  const calls=[];
  const auth={
    resetPasswordForEmail:async (...args)=>{calls.push(["request",...args]);return {error:null}},
    verifyOtp:async (args)=>{calls.push(["verify",args]);return {data:{session:{user},user},error:null}},
    getUser:async()=>({data:{user},error:null}),
    mfa:{
      listFactors:async()=>({data:{all:factors},error:null}),
      challengeAndVerify:async args=>{calls.push(["mfa",args]);return {data:{access_token:"fixture"},error:null}},
      getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:"aal2",nextLevel:"aal2"},error:null})
    },
    updateUser:async args=>{calls.push(["update",args]);return {data:{user},error:null}},
    signOut:async args=>{calls.push(["logout",args]);return {error:null}}
  };
  return {auth,calls};
}
const verify=auth=>r.beginRecovery(auth,email,"123456");
const finish=(auth,s,totp="",ack=true)=>r.completeRecovery(auth,s,pass,pass,totp,()=>ack);
test("exact staging branch only, rejects arbitrary origins and production mode",()=>{
  assert.equal(r.recoveryEnabled("preview",r.RECOVERY_ORIGIN),true);
  for(const mode of ["production","local",undefined])assert.equal(r.recoveryEnabled(mode,r.RECOVERY_ORIGIN),false);
  for(const url of ["http://localhost:3000","https://stepwise-steel.vercel.app",r.RECOVERY_ORIGIN+".example.invalid"])assert.equal(r.recoveryEnabled("preview",url),false);
});
test("password length, UTF-8 byte cap, confirmation and code validation",()=>{
  assert.equal(r.validRecoveryPassword(pass,pass),true);
  for(const p of ["short","🙂".repeat(19),"a".repeat(73),"a".repeat(20)+"\0"])assert.equal(r.validRecoveryPassword(p,p),false);
  assert.equal(r.validRecoveryPassword("🙂".repeat(18),"🙂".repeat(18)),true);
  assert.equal(r.validRecoveryPassword(pass,pass+"x"),false);
  assert.equal(r.validRecoveryCode("001234"),true);
  for(const c of ["12345","1234567","123 456","abcdef"])assert.equal(r.validRecoveryCode(c),false);
});
test("request responses are uniform for unknown accounts, rate limits and network failures",async()=>{
  const {auth,calls}=fake();
  assert.equal(await r.requestRecovery(auth,email),r.REQUEST_MESSAGE);
  assert.deepEqual(calls,[["request",email,{redirectTo:r.RECOVERY_URL}]]);
  for(const failure of ["unknown","rate limit","network"]){
    auth.resetPasswordForEmail=async()=>{if(failure==="network")throw new Error("private");return {error:{message:failure}}};
    assert.equal(await r.requestRecovery(auth,email),r.REQUEST_MESSAGE);
  }
  assert.equal(await r.requestRecovery(auth,"invalid"),r.REQUEST_MESSAGE);
});
test("valid recovery code only, own account update and global signout",async()=>{
  const {auth,calls}=fake();
  const s=await verify(auth);
  assert.equal(s.factorId,null);
  assert.equal(await finish(auth,s),"complete");
  assert.deepEqual(calls,[["verify",{email,token:"123456",type:"recovery"}],["update",{password:pass}],["logout",{scope:"global"}]]);
});
test("invalid, expired, replayed, anonymous and wrong-account recovery fails closed",async()=>{
  for(const response of [
    {data:{session:null,user:null},error:{message:"expired"}},
    {data:{session:null,user:null},error:{message:"used"}},
    {data:{session:{user:{...user,is_anonymous:true}},user:{...user,is_anonymous:true}},error:null},
    {data:{session:{user:{id:"different"}},user},error:null},
  ]){
    const {auth,calls}=fake();auth.verifyOtp=async()=>response;
    await assert.rejects(verify(auth),{message:r.RECOVERY_ERROR});
    assert.deepEqual(calls,[["logout",{scope:"local"}]]);
  }
  const {auth,calls}=fake();auth.getUser=async()=>({data:{user:{...user,id:"different"}},error:null});
  await assert.rejects(verify(auth),{message:r.RECOVERY_ERROR});
  assert.equal(calls.some(c=>c[0]==="update"),false);
});
test("MFA is preserved and challenged before password update",async()=>{
  const {auth,calls}=fake([factor]);
  const s=await verify(auth);
  assert.equal(s.factorId,fid);
  assert.equal(await finish(auth,s,"654321"),"complete");
  assert.deepEqual(calls.map(c=>c[0]),["verify","mfa","update","logout"]);
  assert.deepEqual(calls[1][1],{factorId:fid,code:"654321"});
});
test("pending or unsupported MFA factors and ambiguous state fail closed",async()=>{
  for(const factors of [[{...factor,status:"unverified"}],[{...factor,factor_type:"phone"}],[factor,factor]]){
    const {auth,calls}=fake(factors);await assert.rejects(verify(auth));assert.equal(calls.some(c=>c[0]==="update"),false);
  }
});
test("MFA missing/incorrect/AAL1, changed factor or expired session never updates password",async()=>{
  for(const scenario of ["missing","incorrect","aal1","factor changed","expired","remote user changed"]){
    const {auth,calls}=fake([factor]);
    let s=await verify(auth);
    if(scenario==="incorrect")auth.mfa.challengeAndVerify=async()=>({data:null,error:{message:"invalid"}});
    if(scenario==="aal1")auth.mfa.getAuthenticatorAssuranceLevel=async()=>({data:{currentLevel:"aal1",nextLevel:"aal2"},error:null});
    if(scenario==="factor changed")auth.mfa.listFactors=async()=>({data:{all:[]},error:null});
    if(scenario==="expired")s={...s,expiresAt:Date.now()-1};
    if(scenario==="remote user changed")auth.getUser=async()=>({data:{user:{...user,id:"other"}},error:null});
    assert.equal(await finish(auth,s,scenario==="missing"?"":"654321"),"verification-failed",scenario);
    assert.equal(calls.some(c=>c[0]==="update"),false,scenario);
  }
});
test("uncertain password mutation is not success and still attempts global revocation",async()=>{
  const {auth,calls}=fake();const s=await verify(auth);
  auth.updateUser=async()=>{throw new Error("network")};
  assert.equal(await finish(auth,s),"change-uncertain");
  assert.deepEqual(calls.at(-1),["logout",{scope:"global"}]);
});
test("global logout requires genuine transport acknowledgement, not SDK null error",async()=>{
  const {auth}=fake();const s=await verify(auth);
  assert.equal(await finish(auth,s,"",false),"revocation-uncertain");
  auth.signOut=async()=>({error:{message:"network"}});
  assert.equal(await finish(auth,s),"revocation-uncertain");
});
test("real pinned SDK recovery integration with synthetic network and strict transport",async()=>{
  const env={...process.env}, originalFetch=globalThis.fetch;
  const staging="https://"+d.STAGING_REF+".supabase.co";
  const key=["e30",Buffer.from(JSON.stringify({iss:"supabase",ref:d.STAGING_REF,role:"anon"})).toString("base64url"),"fakeSignature"].join(".");
  const now=Math.floor(Date.now()/1000);
  const token=["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",Buffer.from(JSON.stringify({iss:staging+"/auth/v1",sub:uid,aud:"authenticated",role:"authenticated",aal:"aal1",iat:now,exp:now+3600,is_anonymous:false,session_id:fid})).toString("base64url"),"fakeSignature"].join(".");
  const remoteUser={...user,role:"authenticated",aud:"authenticated",created_at:new Date().toISOString(), app_metadata:{provider:"email"},user_metadata:{},factors:[]};
  const calls=[];let logoutStatus=204;let created;
  const json=data=>new Response(JSON.stringify(data),{headers:{"Content-Type":"application/json"}});
  globalThis.fetch=async(input,init={})=>{
    const u=new URL(input instanceof Request?input.url:input);assert.equal(u.origin,staging);
    assert.equal(init.redirect,"error");assert.equal(init.referrerPolicy,"no-referrer");
    const m=init.method??"GET";calls.push(m+" "+u.pathname);
    if(u.pathname==="/auth/v1/recover"){assert.equal(u.searchParams.get("redirect_to"),r.RECOVERY_URL);return json({});}
    if(u.pathname==="/auth/v1/verify"){assert.equal(JSON.parse(init.body).type,"recovery");return json({access_token:token,refresh_token:"fake-refresh",expires_in:3600,token_type:"bearer",user:remoteUser});}
    if(u.pathname==="/auth/v1/user")return json(remoteUser);
    if(u.pathname==="/auth/v1/logout"){assert.equal(u.searchParams.get("scope"),"global");return logoutStatus===204?new Response(null,{status:204}):new Response(JSON.stringify({code:"bad_jwt",message:"synthetic"}),{status:403,headers:{"Content-Type":"application/json"}});}
    throw new Error("unexpected synthetic endpoint");
  };
  try{
    Object.assign(process.env,{NEXT_PUBLIC_STEPWISE_DEPLOYMENT:"preview",NEXT_PUBLIC_SUPABASE_URL:staging,NEXT_PUBLIC_SUPABASE_ANON_KEY:key});
    let scoped;
    const c=load("src/lib/recoveryClient.ts",id=>{
      if(id==="./deploymentIsolation")return d;if(id==="./passwordRecovery")return r;
      if(id==="@supabase/supabase-js")return {createClient:(url,key,options)=>{scoped=options.global.fetch;assert.equal(options.auth.persistSession,false);assert.equal(options.auth.detectSessionInUrl,false);return require(id).createClient(url,key,options)}};
      return require(id);
    });
    const location={origin:r.RECOVERY_ORIGIN,pathname:r.RECOVERY_PATH,search:"",hash:""};
    for(const locationOverride of [{origin:"https://stepwise-steel.vercel.app"},{search:"?token=fixture"},{hash:"#fixture"},{pathname:"/login"}])assert.throws(()=>c.createRecoveryClient({...location,...locationOverride}));
    process.env.NEXT_PUBLIC_SUPABASE_URL="https://"+d.PRODUCTION_REF+".supabase.co";assert.throws(()=>c.createRecoveryClient(location));process.env.NEXT_PUBLIC_SUPABASE_URL=staging;
    created=c.createRecoveryClient(location);
    for(const [url,method] of [[staging+"/rest/v1/users","GET"],[staging+"/auth/v1/admin/users","GET"],[staging+"/auth/v1/factors","POST"],["https://"+d.PRODUCTION_REF+".supabase.co/auth/v1/recover","POST"]])await assert.rejects(scoped(url,{method}),/blocked/);
    assert.equal(await r.requestRecovery(created.auth,email),r.REQUEST_MESSAGE);
    const s=await verify(created.auth);
    assert.equal(await r.completeRecovery(created.auth,s,pass,pass,"",created.globalLogoutAcknowledged),"complete");
    assert.equal((await created.auth.getSession()).data.session,null);
    assert.equal(created.globalLogoutAcknowledged(),true);
    await created.auth.dispose();
    logoutStatus=403;created=c.createRecoveryClient(location);
    const s2=await verify(created.auth);
    assert.equal(await r.completeRecovery(created.auth,s2,pass,pass,"",created.globalLogoutAcknowledged),"revocation-uncertain");
    assert.equal(created.globalLogoutAcknowledged(),false);
    assert.ok(calls.includes("PUT /auth/v1/user"));
  }finally{
    await created?.auth.dispose();globalThis.fetch=originalFetch;
    for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];Object.assign(process.env,env);
  }
});

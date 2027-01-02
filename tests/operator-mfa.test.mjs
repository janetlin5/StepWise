import test from "node:test";
import assert from "node:assert/strict";
import { runOperatorMfa, stagingAuthFetch, STAGING_ORIGIN } from "../tools/operator-mfa-core.mjs";

const uid="00000000-0000-4000-8000-000000000001", other="00000000-0000-4000-8000-000000000002", factor="00000000-0000-4000-8000-000000000003";
const key="sb_publishable_synthetic_test_key", result=data=>({data,error:null});
const user={id:uid,is_anonymous:false}, existing={id:factor,factor_type:"totp",status:"verified"};
function fixture({factors=[],initialUser=user,postUser=user,loginError=false,challengeError=false,logoutError=false,after=[existing],enrollData,initialAal="aal1",acceptAal1=false,postAal="aal2",postSub=uid}={}) {
  let listing=0;
  const calls=[];
  const auth={
    signInWithPassword:async()=>{calls.push("login");return loginError?{data:{session:null},error:new Error("secret raw error")}:result({user:initialUser,session:{user:initialUser,access_token:"initial"}})},
    mfa:{
      listFactors:async()=>{calls.push("factors");return result({all:listing++===0?factors:after})},
      enroll:async args=>{calls.push("enroll");assert.equal(args.factorType,"totp");return result(enrollData??{id:factor,type:"totp",totp:{secret:"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"}})},
      challengeAndVerify:async args=>{calls.push("challenge");assert.equal(args.factorId,factor);assert.equal(args.code,"123456");return challengeError?{data:null,error:new Error("sensitive")}:result({})}
    },
    getSession:async()=>{calls.push("getSession");return result({session:{user:postUser,access_token:"verified"}})},
    signOut:async args=>{calls.push("logout");assert.deepEqual(args,{scope:"local"});return {error:logoutError?new Error("sensitive"):null}}
  };
  const opts={auth,publishableKey:key,expectedUserId:uid,email:"synthetic@example.invalid",password:"synthetic",
    confirmEnroll:async()=>{calls.push("consent");return true},
    showEnrollmentSecret:async()=>{calls.push("show")},
    readCode:async()=>{calls.push("code");return "123456"},
    verifyClaims:async ({token,operator})=>{
      calls.push("verify:"+token+":"+operator);
      if(token==="initial"){
        if(operator&&!acceptAal1)throw new Error("denied");
        return {sub:uid,aal:initialAal};
      }
      return {sub:postSub,aal:postAal};
    }};
  return {calls,opts};
}
test("new factor: explicit confirmation, password denial, verified AAL2, current logout, no grant or secrets",async()=>{
 const f=fixture();const r=await runOperatorMfa(f.opts);
 assert.deepEqual(r,{mode:"enroll",passwordOnlyDenied:true,freshAal2:true,factorVerified:true,localLogout:true,operatorAuthorizationGranted:false});
 assert.deepEqual(f.calls,["login","verify:initial:false","verify:initial:true","factors","consent","enroll","show","code","challenge","getSession","verify:verified:true","factors","logout"]);
});
test("existing verified factor is re-challenged, not replaced",async()=>{
 const f=fixture({factors:[existing]});assert.equal((await runOperatorMfa(f.opts)).mode,"challenge");
 assert.ok(!f.calls.includes("consent")&&!f.calls.includes("enroll")&&!f.calls.includes("show"));
});
for(const [name,cfg] of Object.entries({
 "wrong account":{initialUser:{...user,id:other}},
 "anonymous account":{initialUser:{...user,is_anonymous:true}},
 "unexpected initial MFA":{initialAal:"aal2"},
 "password-only authorization bypass":{acceptAal1:true},
 "unverified factor":{factors:[{...existing,status:"unverified"}]},
 "multiple factors":{factors:[existing,{...existing,id:other}]},
 "non TOTP factor":{factors:[{...existing,factor_type:"phone"}]},
 "malformed enrollment":{enrollData:{id:factor,type:"totp",totp:{secret:"not-valid!"}}},
 "challenge rejected":{challengeError:true},
 "post challenge subject mismatch":{postUser:{...user,id:other}},
 "post verification subject mismatch":{postSub:other},
 "post verification AAL1":{postAal:"aal1"},
 "factor not verified":{after:[{...existing,status:"unverified"}]},
 "logout failed":{logoutError:true}
})) test("fails closed: "+name,async()=>{
 const f=fixture(cfg);await assert.rejects(runOperatorMfa(f.opts));assert.equal(f.calls.at(-1),"logout");
});
test("no automatic enrollment after user cancels",async()=>{
 const f=fixture();f.opts.confirmEnroll=async()=>false;await assert.rejects(runOperatorMfa(f.opts),/canceled/);assert.ok(!f.calls.includes("enroll"));assert.equal(f.calls.at(-1),"logout");
});
test("malformed TOTP never submitted",async()=>{
 const f=fixture();f.opts.readCode=async()=>"12345";await assert.rejects(runOperatorMfa(f.opts),/six-digit/);assert.ok(!f.calls.includes("challenge"));assert.equal(f.calls.at(-1),"logout");
});
test("password failure does not create a factor",async()=>{
 const f=fixture({loginError:true});await assert.rejects(runOperatorMfa(f.opts),/sign-in failed/);assert.deepEqual(f.calls,["login"]);
});
test("secret/service key and non UUID blocked before Auth",async()=>{
 for(const override of [{publishableKey:"sb_secret_test"},{publishableKey:"eyJ.service.role"},{expectedUserId:"not-uuid"}]){
  const f=fixture();await assert.rejects(runOperatorMfa({...f.opts,...override}));assert.deepEqual(f.calls,[]);
 }
});
test("network is staging Auth only, no redirect or cache",async()=>{
 const calls=[];const fetch=stagingAuthFetch(async(u,i)=>{calls.push([u,i]);return {ok:true}});
 await fetch(STAGING_ORIGIN+"/auth/v1/token?grant_type=password");
 assert.equal(calls[0][1].redirect,"error");assert.equal(calls[0][1].cache,"no-store");
 for(const url of ["https://bxtubgadqbairjkainja.supabase.co/auth/v1/token",STAGING_ORIGIN+"/rest/v1/anything",STAGING_ORIGIN+"/auth/v1/admin/users",STAGING_ORIGIN+"/auth/v1/signup",STAGING_ORIGIN+"/auth/v1/%61dmin/users","http://qupjydslpcwzxherpvbf.supabase.co/auth/v1/user","https://qupjydslpcwzxherpvbf.supabase.co.example.invalid/auth/v1/user"])
  await assert.rejects(fetch(url),/blocked/);
 assert.equal(calls.length,1);
});

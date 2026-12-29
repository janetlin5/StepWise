begin;
do $$
declare o uuid:=gen_random_uuid(); os uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); us uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); others uuid:=gen_random_uuid();
 r uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid();
 age uuid:=gen_random_uuid(); guardian uuid:=gen_random_uuid(); t timestamptz:=now(); deadline timestamptz:=now()+interval '10 minutes';
 h bytea:=decode(repeat('ab',32),'hex'); p bytea:=decode(repeat('cd',32),'hex'); role_name text; tbl text; fn record;
begin
 if current_database() not in ('stepwise_eligibility','stepwise_eligibility_replay','stepwise_provision_restore') then raise exception 'disposable only';end if;
 foreach tbl in array array['verification_method','enrollment_operator','evidence_claim','provisioning_intent'] loop
  if not exists(select from pg_class where oid=('stepwise_enrollment.'||tbl)::regclass and relrowsecurity) then raise exception 'RLS missing';end if;
  foreach role_name in array array['anon','authenticated','service_role','supabase_auth_admin'] loop
   if has_table_privilege(role_name,'stepwise_enrollment.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(role_name,'stepwise_enrollment.'||tbl,'SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'table ACL leak';end if;
  end loop;
 end loop;
 for fn in select oid,proname,prosecdef from pg_proc where pronamespace='stepwise_enrollment'::regnamespace and proname<>'reject_unapproved_signup' loop
  if fn.prosecdef then raise exception 'definer privilege';end if;
  foreach role_name in array array['anon','authenticated','service_role','supabase_auth_admin'] loop
   if has_function_privilege(role_name,fn.oid,'EXECUTE') then raise exception 'routine ACL leak %',fn.proname;end if;
  end loop;
 end loop;
 insert into auth.users(id,email) values(o,'operator@example.invalid'),(u,'learner@example.invalid'),(other,'other@example.invalid');
 insert into auth.sessions(id,user_id) values(os,o),(us,u),(others,other);
 insert into stepwise_enrollment.reviewed_evidence values(r,s,o,'US','13_17','pilot-enrollment-v1','synthetic-verified',age,t,guardian,t,t,t,t+interval '1 day',null,null);
 insert into stepwise_enrollment.reviewed_evidence values(r2,s2,o,'US','18_plus','pilot-enrollment-v1','synthetic-verified',guardian,t,null,null,t,t,t+interval '1 day',null,null);
 insert into stepwise_enrollment.enrollment_operator values(o,t,t+interval '1 day',true);
 perform set_config('request.jwt.claim.sub',o::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal2')::text,true);
 if stepwise_enrollment.prepare_provisioning(r,s,u,k,h,p,deadline) then raise exception 'unapproved method accepted';end if;
 insert into stepwise_enrollment.verification_method values('synthetic-verified',t,t+interval '1 day',true,gen_random_uuid());
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal1','user_metadata',jsonb_build_object('aal','aal2'))::text,true);
 if stepwise_enrollment.prepare_provisioning(r,s,u,k,h,p,deadline) then raise exception 'MFA bypass';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal2')::text,true);
 if not stepwise_enrollment.prepare_provisioning(r,s,u,k,h,p,deadline) then raise exception 'approved preparation denied';end if;
 if not stepwise_enrollment.prepare_provisioning(r,s,u,k,h,p,deadline) then raise exception 'retry not idempotent';end if;
 if stepwise_enrollment.prepare_provisioning(r,s,u,k2,h,p,deadline) then raise exception 'request substitution';end if;
 if stepwise_enrollment.prepare_provisioning(r2,s2,other,k2,h,p,deadline) then raise exception 'cross-purpose evidence reused';end if;
 if exists(select from stepwise_enrollment.provisioning_intent where review_id=r2) or exists(select from stepwise_enrollment.invitation where review_id=r2) then raise exception 'partial conflict write';end if;
 if stepwise_auth.tutor_eligibility_current(u) then raise exception 'prepared only eligible';end if;
 perform set_config('request.jwt.claim.sub',other::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',other,'session_id',others,'aal','aal1')::text,true);
 if stepwise_enrollment.finalize_provisioning(r,s,k,h,p) or stepwise_enrollment.withdraw_provisioning(r) then raise exception 'cross-account action';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',us,'aal','aal1')::text,true);
 if stepwise_enrollment.finalize_provisioning(r,s,k,h,h) or stepwise_enrollment.finalize_provisioning(r,s,k,p,p) then raise exception 'proof or invitation mismatch';end if;
 update stepwise_enrollment.verification_method set enabled=false where method_version='synthetic-verified';
 if stepwise_enrollment.finalize_provisioning(r,s,k,h,p) then raise exception 'disabled method accepted';end if;
 update stepwise_enrollment.verification_method set enabled=true where method_version='synthetic-verified';
 update auth.sessions set not_after=t-interval '1 second' where id=us;
 if stepwise_enrollment.finalize_provisioning(r,s,k,h,p) then raise exception 'expired session accepted';end if;
 update auth.sessions set not_after=null where id=us;
 if not stepwise_enrollment.finalize_provisioning(r,s,k,h,p) then raise exception 'valid completion denied';end if;
 if not stepwise_enrollment.finalize_provisioning(r,s,k,h,p) then raise exception 'completion retry denied';end if;
 if not stepwise_auth.tutor_eligibility_current(u) then raise exception 'bound approval missing';end if;
 update stepwise_enrollment.verification_method set enabled=false where method_version='synthetic-verified';
 if stepwise_auth.tutor_eligibility_current(u) then raise exception 'disabled method retained access';end if;
 update stepwise_enrollment.verification_method set enabled=true where method_version='synthetic-verified';
 if exists(select from stepwise_enrollment.provisioning_intent where review_id=r and proof_commitment is not null) or exists(select from stepwise_enrollment.invitation where review_id=r and token_digest is not null) then raise exception 'secret verifier retained';end if;
 if not stepwise_enrollment.withdraw_provisioning(r) or not stepwise_enrollment.withdraw_provisioning(r) then raise exception 'withdrawal retry denied';end if;
 if stepwise_auth.tutor_eligibility_current(u) or stepwise_enrollment.finalize_provisioning(r,s,k,h,p) then raise exception 'revoked access or retry';end if;
 if stepwise_enrollment.reject_unapproved_signup(null)->'error'->>'http_code' is distinct from '403' or exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'closed gate changed';end if;
end $$;
rollback;
\echo PASS: method registry, operator AAL2, evidence isolation, account proof, atomic idempotent provisioning and withdrawal

begin;
do $$
declare r uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); op uuid:=gen_random_uuid();
 r2 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid();
 t timestamptz:=now(); h bytea:=decode(repeat('ab',32),'hex'); h2 bytea:=decode(repeat('cd',32),'hex'); n text;
begin
 if current_database() not in ('stepwise_eligibility','stepwise_eligibility_replay') then raise exception 'disposable CI only';end if;
 foreach n in array array['anon','authenticated','service_role','supabase_auth_admin'] loop
  if has_table_privilege(n,'stepwise_enrollment.reviewed_evidence','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   or has_any_column_privilege(n,'stepwise_enrollment.reviewed_evidence','SELECT,INSERT,UPDATE,REFERENCES')
   or has_table_privilege(n,'stepwise_enrollment.invitation','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   or has_any_column_privilege(n,'stepwise_enrollment.invitation','SELECT,INSERT,UPDATE,REFERENCES')
   or has_function_privilege(n,'stepwise_enrollment.issue_invitation(uuid,uuid,uuid,bytea,uuid,timestamptz)','EXECUTE')
   or has_function_privilege(n,'stepwise_enrollment.consume_invitation(uuid,uuid,uuid,bytea)','EXECUTE')
   or has_function_privilege(n,'stepwise_enrollment.purge_expired_unlinked_review(uuid)','EXECUTE')
   or has_function_privilege(n,'stepwise_enrollment.revoke_review(uuid,uuid)','EXECUTE') then raise exception 'privilege leak %',n;end if;
 end loop;
 if (select count(*) from pg_class where oid in ('stepwise_enrollment.reviewed_evidence'::regclass,'stepwise_enrollment.invitation'::regclass) and relrowsecurity)<>2 then raise exception 'RLS missing';end if;
 begin
  insert into stepwise_enrollment.reviewed_evidence values(r,s,op,'US','13_17','pilot-enrollment-v1','synthetic',gen_random_uuid(),t,null,null,t,t,t+interval '1 day',null,null);
  raise exception 'teen missing consent accepted';
 exception when check_violation then null;end;
 begin
  insert into stepwise_enrollment.reviewed_evidence values(r,s,op,'US','under_13','pilot-enrollment-v1','synthetic',gen_random_uuid(),t,null,null,t,t,t+interval '1 day',null,null);
  raise exception 'under 13 accepted';
 exception when check_violation then null;end;
 begin
  insert into stepwise_enrollment.reviewed_evidence values(r,s,op,'TW','18_plus','pilot-enrollment-v1','synthetic',gen_random_uuid(),t,null,null,t,t,t+interval '1 day',null,null);
  raise exception 'unsupported market accepted';
 exception when check_violation then null;end;
 insert into stepwise_enrollment.reviewed_evidence values(r,s,op,'US','13_17','pilot-enrollment-v1','synthetic',gen_random_uuid(),t,gen_random_uuid(),t,t,t,t+interval '1 day',null,null);
 insert into stepwise_enrollment.reviewed_evidence values(r2,s2,op,'US','18_plus','pilot-enrollment-v1','synthetic',gen_random_uuid(),t,null,null,t,t,t+interval '1 day',null,null);
 if stepwise_enrollment.issue_invitation(r,s2,target,h,op,t+interval '1 hour') then raise exception 'foreign subject';end if;
 if stepwise_enrollment.issue_invitation(r,s,target,h,op,t+interval '25 hours') then raise exception 'overlong invite';end if;
 if not stepwise_enrollment.issue_invitation(r,s,target,h,op,t+interval '1 hour') then raise exception 'valid issue failed';end if;
 if stepwise_enrollment.issue_invitation(r,s,t2,h2,op,t+interval '1 hour') then raise exception 'duplicate issue';end if;
 if stepwise_enrollment.issue_invitation(r2,s2,target,h2,op,t+interval '1 hour') then raise exception 'duplicate target';end if;
 if stepwise_enrollment.consume_invitation(r,s2,target,h) or stepwise_enrollment.consume_invitation(r,s,t2,h) or stepwise_enrollment.consume_invitation(r,s,target,h2) or stepwise_enrollment.consume_invitation(r,s,target,null) then raise exception 'invalid redemption accepted';end if;
 insert into auth.users(id,email) values(target,'fixture@example.invalid'),(t2,'other@example.invalid');
 insert into stepwise_auth.tutor_eligibility values(target,'13_17','pilot-eligibility-v1',r,t,t,t,t+interval '1 day',null);
 if stepwise_auth.tutor_eligibility_current(target) then raise exception 'unconsumed invitation granted eligibility';end if;
 if not stepwise_enrollment.consume_invitation(r,s,target,h) or stepwise_enrollment.consume_invitation(r,s,target,h) then raise exception 'one-time consumption';end if;
 if exists(select 1 from stepwise_enrollment.invitation where review_id=r and token_digest is not null) then raise exception 'digest retained';end if;
 if not stepwise_auth.tutor_eligibility_current(target) then raise exception 'bound synthetic approval denied';end if;
 insert into stepwise_auth.tutor_eligibility values(t2,'18_plus','pilot-eligibility-v1',gen_random_uuid(),t,null,t,t+interval '1 day',null);
 if stepwise_auth.tutor_eligibility_current(t2) then raise exception 'legacy evidence bypass';end if;
 if not stepwise_enrollment.revoke_review(r,op) or not stepwise_enrollment.revoke_review(r,op) then raise exception 'idempotent revocation';end if;
 if stepwise_auth.tutor_eligibility_current(target) or not exists(select from stepwise_auth.tutor_eligibility where user_id=target and revoked_at is not null) then raise exception 'eligibility revocation failed';end if;
 if not stepwise_enrollment.issue_invitation(r2,s2,t2,h2,op,t+interval '1 hour') then raise exception 'adult issue';end if;
 if not stepwise_enrollment.revoke_review(r2,op) or stepwise_enrollment.consume_invitation(r2,s2,t2,h2) then raise exception 'withdrawn invite redeemed';end if;
 if stepwise_enrollment.purge_expired_unlinked_review(r) then raise exception 'early or linked purge';end if;
 insert into stepwise_enrollment.reviewed_evidence values(gen_random_uuid(),gen_random_uuid(),op,'US','18_plus','pilot-enrollment-v1','synthetic',gen_random_uuid(),t-interval '32 days',null,null,t-interval '32 days',t-interval '32 days',t-interval '31 days',null,null) returning review_id into r2;
 if not stepwise_enrollment.purge_expired_unlinked_review(r2) then raise exception 'expired unlinked purge failed';end if;
 if stepwise_enrollment.reject_unapproved_signup(null)->'error'->>'http_code' is distinct from '403' then raise exception 'closed Auth hook changed';end if;
 if exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'paid gate opened';end if;
end $$;
rollback;
\echo PASS: reviewed evidence, permissions, one-time subject/account binding, and revocation

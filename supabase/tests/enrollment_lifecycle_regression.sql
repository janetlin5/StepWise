begin;
do $$
declare o uuid:=gen_random_uuid(); os uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); us uuid:=gen_random_uuid();
 old uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid(); subject uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid();
 old_age uuid:=gen_random_uuid(); purge_id uuid:=gen_random_uuid(); hold_id uuid:=gen_random_uuid();
 t timestamptz:=now(); past timestamptz:=now()-interval '2 days'; h bytea:=decode(repeat('ab',32),'hex'); p bytea:=decode(repeat('cd',32),'hex');
 a bytea:=decode(repeat('ef',32),'hex'); b bytea:=decode(repeat('12',32),'hex'); role_name text; fn record; removed integer;
begin
 if current_database() not in ('stepwise_eligibility','stepwise_eligibility_replay','stepwise_provision_restore') then raise exception 'disposable only';end if;
 foreach role_name in array array['anon','authenticated','service_role','supabase_auth_admin'] loop
  if has_table_privilege(role_name,'stepwise_enrollment.retention_control','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(role_name,'stepwise_enrollment.retention_control','SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'retention ACL leak';end if;
  for fn in select oid,proname from pg_proc where pronamespace='stepwise_enrollment'::regnamespace and proname<>'reject_unapproved_signup' loop
   if has_function_privilege(role_name,fn.oid,'EXECUTE') then raise exception 'routine ACL leak %',fn.proname;end if;
  end loop;
 end loop;
 insert into auth.users(id,email) values(o,'renew-operator@example.invalid'),(u,'renew-learner@example.invalid');
 insert into auth.sessions(id,user_id) values(os,o),(us,u);
 insert into stepwise_enrollment.enrollment_operator values(o,past,t+interval '1 day',true);
 insert into stepwise_enrollment.verification_method values('synthetic-renew',past,t+interval '1 day',true,gen_random_uuid());
 -- Realistic prior completed, naturally expired review (no revoked consent).
 insert into stepwise_enrollment.reviewed_evidence values(old,subject,o,'US','18_plus','pilot-enrollment-v1','synthetic-renew',old_age,past,null,null,past,past,past+interval '1 day',null,null);
 insert into stepwise_enrollment.evidence_claim values(old_age,old,'age');
 insert into stepwise_enrollment.invitation values(old,u,o,null,past,past+interval '10 minutes',past+interval '1 minute');
 insert into stepwise_enrollment.provisioning_intent values(old,k,u,o,'synthetic-renew',null,past,past+interval '10 minutes',past+interval '1 minute');
 insert into stepwise_auth.tutor_eligibility(user_id,age_band,policy_version,evidence_ref,learner_notice_accepted_at,guardian_confirmed_at,reviewed_at,expires_at)
 values(u,'18_plus','pilot-eligibility-v1',old,past,null,past,past+interval '1 day');
 insert into stepwise_enrollment.reviewed_evidence values(fresh,subject,o,'US','18_plus','pilot-enrollment-v1','synthetic-renew',gen_random_uuid(),t,null,null,t,t,t+interval '1 day',null,null,old);
 perform set_config('request.jwt.claim.sub',o::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal2')::text,true);
 if stepwise_enrollment.prepare_provisioning(fresh,subject,u,k2,a,b,t+interval '10 minutes') then raise exception 'ordinary path accepts renewal';end if;
 update stepwise_enrollment.reviewed_evidence set revoked_at=t,revoked_by=u where review_id=old;
 if stepwise_enrollment.prepare_renewal(old,fresh,subject,u,k2,a,b,t+interval '10 minutes') then raise exception 'withdrawn review reopened';end if;
 update stepwise_enrollment.reviewed_evidence set revoked_at=null,revoked_by=null where review_id=old;
 if not stepwise_enrollment.prepare_renewal(old,fresh,subject,u,k2,a,b,t+interval '10 minutes') then raise exception 'renewal prepare denied';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',us,'aal','aal1')::text,true);
 if stepwise_enrollment.finalize_provisioning(fresh,subject,k2,a,b) or stepwise_enrollment.finalize_renewal(old,fresh,subject,k2,a,a) then raise exception 'renewal proof bypass';end if;
 if not exists(select from stepwise_auth.tutor_eligibility where user_id=u and evidence_ref=old) then raise exception 'failed renewal destroyed old projection';end if;
 if not stepwise_enrollment.finalize_renewal(old,fresh,subject,k2,a,b) or not stepwise_enrollment.finalize_renewal(old,fresh,subject,k2,a,b) then raise exception 'renewal or retry denied';end if;
 if not stepwise_auth.tutor_eligibility_current(u) or not exists(select from stepwise_enrollment.reviewed_evidence where review_id=old and revoked_at is not null) then raise exception 'renewed state incorrect';end if;
 if stepwise_enrollment.finalize_provisioning(old,subject,k,h,p) then raise exception 'old proof revived';end if;
 if not stepwise_enrollment.withdraw_current_consent() or stepwise_enrollment.finalize_renewal(old,fresh,subject,k2,a,b) then raise exception 'withdrawn renewal revived';end if;
 -- Disabled-by-default retention. Explicit approval fixture only.
 insert into stepwise_enrollment.reviewed_evidence values(purge_id,gen_random_uuid(),o,'US','18_plus','pilot-enrollment-v1','synthetic-renew',gen_random_uuid(),t-interval '62 days',null,null,t-interval '62 days',t-interval '62 days',t-interval '32 days',null,null);
 insert into stepwise_enrollment.reviewed_evidence values(hold_id,gen_random_uuid(),o,'US','18_plus','pilot-enrollment-v1','synthetic-renew',gen_random_uuid(),t-interval '62 days',null,null,t-interval '62 days',t-interval '62 days',t-interval '32 days',null,null,null,true);
 if stepwise_enrollment.purge_expired_unlinked_review(purge_id) or stepwise_enrollment.purge_expired_batch(100)<>0 then raise exception 'unapproved deletion';end if;
 update stepwise_enrollment.retention_control set enabled=true,approval_ref=gen_random_uuid();
 if stepwise_enrollment.purge_expired_batch(0)<>0 or stepwise_enrollment.purge_expired_batch(101)<>0 then raise exception 'batch limit bypass';end if;
 removed:=stepwise_enrollment.purge_expired_batch(1);
 if removed<>1 then raise exception 'purge expected 1 actual %',removed;end if;
 if not exists(select from stepwise_enrollment.reviewed_evidence where review_id=hold_id) then raise exception 'held evidence deleted';end if;
 if exists(select from stepwise_enrollment.reviewed_evidence where review_id=purge_id) then raise exception 'purge candidate retained';end if;
 if stepwise_enrollment.purge_expired_unlinked_review(old) or stepwise_enrollment.purge_expired_unlinked_review(fresh) or stepwise_enrollment.purge_expired_batch(100)<>0 then raise exception 'linked review removed';end if;
 if stepwise_enrollment.enrollment_health()->>'retention_enabled'<>'true' or stepwise_enrollment.enrollment_health()->>'paid_dispatch'<>'false' then raise exception 'health mismatch';end if;
end $$;
rollback;
\echo PASS: fresh consent renewal, proof rollback, history preservation, withdrawal, disabled bounded retention and holds

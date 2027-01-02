begin;
do $$
declare o uuid:=gen_random_uuid(); os uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); us uuid:=gen_random_uuid(); impostor uuid:=gen_random_uuid();
 r uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid();
 t timestamptz:=now(); h bytea:=decode(repeat('ab',32),'hex'); p bytea:=decode(repeat('cd',32),'hex'); role_name text;
begin
 if current_database() not in ('stepwise_eligibility','stepwise_eligibility_replay','stepwise_provision_restore') then raise exception 'disposable only';end if;
 foreach role_name in array array['anon','authenticated','service_role','supabase_auth_admin'] loop
  if has_table_privilege(role_name,'stepwise_enrollment.auth_operation','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(role_name,'stepwise_enrollment.auth_operation','SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'operation ACL leak';end if;
 end loop;
 insert into auth.users(id,email) values(o,'saga-operator@example.invalid'),(impostor,'saga-impostor@example.invalid');
 insert into auth.sessions(id,user_id) values(os,o);
 insert into stepwise_enrollment.enrollment_operator values(o,t,t+interval '1 day',true);
 insert into stepwise_enrollment.verification_method values('synthetic-saga',t,t+interval '1 day',true,gen_random_uuid());
 insert into stepwise_enrollment.reviewed_evidence values(r,s,o,'US','18_plus','pilot-enrollment-v1','synthetic-saga',gen_random_uuid(),t,null,null,t,t,t+interval '1 day',null,null);
 perform set_config('request.jwt.claim.sub',o::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal1')::text,true);
 if stepwise_enrollment.reserve_auth_operation(r,k) then raise exception 'AAL1 saga reservation';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal2')::text,true);
 if not stepwise_enrollment.reserve_auth_operation(r,k) or not stepwise_enrollment.reserve_auth_operation(r,k) then raise exception 'reservation or retry failed';end if;
 if stepwise_enrollment.reserve_auth_operation(r,gen_random_uuid()) or stepwise_enrollment.observe_auth_operation(r,k,impostor) or stepwise_enrollment.prepare_observed_account(r,s,u,k,h,p,t+interval '10 minutes') then raise exception 'request substitution or unobserved prepare';end if;
 update auth.users set raw_user_meta_data=jsonb_build_object('stepwise_enrollment_operation',k) where id=impostor;
 if stepwise_enrollment.observe_auth_operation(r,k,impostor) then raise exception 'user metadata marker trusted';end if;
 insert into auth.users(id,email,created_at,raw_app_meta_data) values(u,'saga-learner@example.invalid',clock_timestamp(),jsonb_build_object('stepwise_enrollment_operation',k));
 insert into auth.sessions(id,user_id) values(us,u);
 if not stepwise_enrollment.observe_auth_operation(r,k,u) or not stepwise_enrollment.observe_auth_operation(r,k,u) then raise exception 'observation or retry failed';end if;
 if stepwise_enrollment.record_invitation_delivery(r,k,receipt) then raise exception 'delivery before prepare';end if;
 if not stepwise_enrollment.prepare_observed_account(r,s,u,k,h,p,t+interval '10 minutes') then raise exception 'prepare failed';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',us,'aal','aal1')::text,true);
 if stepwise_enrollment.finalize_observed_account(r,s,k,h,p) then raise exception 'undelivered finalized';end if;
 perform set_config('request.jwt.claim.sub',o::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal2')::text,true);
 if not stepwise_enrollment.record_invitation_delivery(r,k,receipt) or not stepwise_enrollment.record_invitation_delivery(r,k,receipt) or stepwise_enrollment.record_invitation_delivery(r,k,gen_random_uuid()) then raise exception 'delivery idempotency';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',us,'aal','aal1')::text,true);
 if not stepwise_enrollment.finalize_observed_account(r,s,k,h,p) then raise exception 'observed finalization failed';end if;
 if not stepwise_auth.tutor_eligibility_current(u) then raise exception 'observed eligibility missing';end if;
 perform set_config('request.jwt.claim.sub',o::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'session_id',os,'aal','aal2')::text,true);
 if not stepwise_enrollment.cancel_auth_operation(r,k) or not stepwise_enrollment.cancel_auth_operation(r,k) then raise exception 'compensation failed';end if;
 if stepwise_auth.tutor_eligibility_current(u) then raise exception 'compensation left eligibility';end if;
 if not exists(select from auth.users where id=u) or stepwise_enrollment.auth_operation_health()->>'canceled_observed'<>'1' then raise exception 'ambiguous account removed or not reported';end if;
end $$;
rollback;
\echo PASS: durable Auth reservation, verified creation marker, delivery receipt, completion and fail-closed compensation

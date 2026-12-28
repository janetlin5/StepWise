-- Disposable databases only. Synthetic accounts; transaction rolls back.
begin;
do $$
declare adult uuid:=gen_random_uuid(); teen uuid:=gen_random_uuid(); other_user uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 k uuid:=gen_random_uuid(); ex uuid:=gen_random_uuid(); f bytea:=decode(repeat('ab',32),'hex'); h bytea; corr uuid; out_ jsonb; role_name text;
 raw text:='{"version":"synthetic-eligibility","models":{"mock":{"maxInputTokens":100,"inputMicrousdPerMillion":1000000,"cachedInputMicrousdPerMillion":500000,"outputMicrousdPerMillion":2000000,"responseModels":["mock-1"]}}}';
 m date:=date_trunc('month',now() at time zone 'UTC')::date;
begin
 if current_database() not in ('stepwise_eligibility','stepwise_eligibility_replay') then raise exception 'disposable only';end if;
 if exists(select 1 from stepwise_auth.tutor_eligibility) or exists(select 1 from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'expected closed empty eligibility migration';end if;
 if not exists(select 1 from pg_class where oid='stepwise_auth.tutor_eligibility'::regclass and relrowsecurity) or exists(select 1 from pg_policy where polrelid='stepwise_auth.tutor_eligibility'::regclass) then raise exception 'eligibility RLS boundary';end if;
 foreach role_name in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(role_name,'stepwise_auth.tutor_eligibility','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(role_name,'stepwise_auth.tutor_eligibility','SELECT,INSERT,UPDATE,REFERENCES') or has_function_privilege(role_name,'stepwise_auth.tutor_eligibility_current(uuid)','EXECUTE') then raise exception 'eligibility role access';end if;
 end loop;
 if has_function_privilege('anon','public.stepwise_tutor_eligible()','EXECUTE') or has_function_privilege('service_role','public.stepwise_tutor_eligible()','EXECUTE') or not has_function_privilege('authenticated','public.stepwise_tutor_eligible()','EXECUTE') then raise exception 'eligibility RPC ACL';end if;
 insert into auth.users(id,email) values(adult,'adult-fixture@example.invalid'),(teen,'teen-fixture@example.invalid'),(other_user,'other-fixture@example.invalid');
 insert into auth.sessions(id,user_id) values(sid,adult);
 begin
  insert into stepwise_auth.tutor_eligibility values(teen,'under_13','pilot-eligibility-v1',gen_random_uuid(),now(),null,now(),now()+interval '1 day',null);
  raise exception 'under 13 accepted';
 exception when check_violation then null;end;
 begin
  insert into stepwise_auth.tutor_eligibility values(teen,'13_17','pilot-eligibility-v1',gen_random_uuid(),now(),null,now(),now()+interval '1 day',null);
  raise exception 'missing guardian evidence accepted';
 exception when check_violation then null;end;
 begin
  insert into stepwise_auth.tutor_eligibility values(teen,'13_17','pilot-eligibility-v1',gen_random_uuid(),now(),now(),now(),now()+interval '31 days',null);
  raise exception 'excessive expiry accepted';
 exception when check_violation then null;end;
 perform set_config('request.jwt.claim.sub',adult::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',sid,'user_metadata',jsonb_build_object('age_band','18_plus','eligible',true))::text,true);
 execute 'set local role authenticated';
 if public.stepwise_tutor_eligible() is not false then raise exception 'self-assertion accepted';end if;
 execute 'reset role';
 insert into stepwise_auth.tutor_eligibility values(adult,'18_plus','pilot-eligibility-v1',gen_random_uuid(),now(),null,now(),now()+interval '1 day',null);
 insert into stepwise_auth.tutor_eligibility values(teen,'13_17','pilot-eligibility-v1',gen_random_uuid(),now(),now(),now(),now()+interval '1 day',null);
 execute 'set local role authenticated';
 if public.stepwise_tutor_eligible() is not true then raise exception 'approved adult denied';end if;
 begin perform 1 from stepwise_auth.tutor_eligibility;raise exception 'direct read';exception when insufficient_privilege then null;end;
 begin update stepwise_auth.tutor_eligibility set expires_at=now()+interval '1 day';raise exception 'self grant';exception when insufficient_privilege then null;end;
 execute 'reset role';
 perform set_config('request.jwt.claim.sub',other_user::text,true);
 execute 'set local role authenticated';
 if public.stepwise_tutor_eligible() is not false then raise exception 'foreign session';end if;
 execute 'reset role';
 perform set_config('request.jwt.claim.sub',adult::text,true);
 update auth.sessions set not_after=now()-interval '1 second' where id=sid;
 execute 'set local role authenticated';
 if public.stepwise_tutor_eligible() is not false then raise exception 'expired session';end if;
 execute 'reset role';
 update auth.sessions set not_after=null where id=sid;
 update auth.users set banned_until=now()+interval '1 day' where id=adult;
 if stepwise_auth.tutor_eligibility_current(adult) then raise exception 'banned accepted';end if;
 update auth.users set banned_until=null where id=adult;
 update stepwise_auth.tutor_eligibility set reviewed_at=now()-interval '2 days',learner_notice_accepted_at=now()-interval '2 days',expires_at=now()-interval '1 day' where user_id=adult;
 if stepwise_auth.tutor_eligibility_current(adult) then raise exception 'expired approval';end if;
 update stepwise_auth.tutor_eligibility set reviewed_at=now(),learner_notice_accepted_at=now(),expires_at=now()+interval '1 day' where user_id=adult;
 if not stepwise_auth.tutor_eligibility_current(teen) then raise exception 'approved teen denied';end if;
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,5000);
 h:=stepwise_usage.register_ai_pricing_policy(raw);
 update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='synthetic-eligibility',policy_sha256=h where singleton;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',other_user,k,true,'ai_message',f,1,120,'openai','mock','synthetic-eligibility',h,ex,10)->>'decision' is distinct from 'ineligible' then raise exception 'guest dispatch permitted';end if;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',other_user,k,false,'ai_message',f,1,120,'openai','mock','synthetic-eligibility',h,ex,10)->>'decision' is distinct from 'ineligible' then raise exception 'unapproved dispatch permitted';end if;
 if public.stepwise_transition_usage('reserve',adult,k,'ai_message',f,500)->>'decision' is distinct from 'reserved' then raise exception 'reserve';end if;
 out_:=public.stepwise_authorize_ai_dispatch_v2('dispatch',adult,k,false,'ai_message',f,1,120,'openai','mock','synthetic-eligibility',h,ex,10);
 corr:=(out_->>'client_request_id')::uuid;
 if out_->>'decision' is distinct from 'authorized' or corr is null then raise exception 'approved dispatch failed %',out_;end if;
 if public.stepwise_record_ai_call_v2('record',adult,k,false,'ai_message',f,1,29,20,2,5,'mock-1','chatcmpl-fixture',ex,corr,'req-fixture')->>'decision' is distinct from 'recorded' then raise exception 'record';end if;
 update stepwise_auth.tutor_eligibility set revoked_at=now() where user_id=adult;
 execute 'set local role authenticated';
 if public.stepwise_tutor_eligible() is not false then raise exception 'revoked RPC accepted';end if;
 execute 'reset role';
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',adult,k,false,'ai_message',f,2,120,'openai','mock','synthetic-eligibility',h,ex,10)->>'decision' is distinct from 'ineligible' then raise exception 'revoked subsequent call';end if;
 if public.stepwise_transition_usage('complete',adult,k,'ai_message',f,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'completed' then raise exception 'settlement blocked';end if;
 delete from auth.users where id=teen;
 if exists (select from stepwise_auth.tutor_eligibility where user_id=teen) then raise exception 'deletion did not cascade';end if;
end $$;
rollback;
\echo PASS: eligibility, grants, live session, guest denial, dispatch revocation, settlement and deletion

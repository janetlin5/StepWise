-- Phase 2D: fully hardened database, rollback-only incident scenario.
-- Synthetic evidence only. Never run against a hosted database.
\set ON_ERROR_STOP on
begin;
do $$ begin
 if current_database() not in ('stepwise_hardened','stepwise_hardened_replay')
    or exists(select from auth.users)
    or exists(select from stepwise_usage.budget_windows)
    or exists(select from stepwise_usage.anonymous_budget_windows)
    or exists(select from stepwise_usage.usage_events)
    or exists(select from stepwise_usage.anonymous_events)
    or exists(select from stepwise_usage.ai_call_receipts)
    or not exists(select from stepwise_usage.ai_dispatch_control where singleton and not enabled and not guest_enabled)
 then raise exception 'empty disabled disposable hardened database required'; end if;
end $$;
\ir age_fixture.sql
do $$
declare u uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); spare uuid:=gen_random_uuid();
 unknown_key uuid:=gen_random_uuid(); guest uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); gs uuid:=gen_random_uuid();
 ex uuid:=gen_random_uuid(); gx uuid:=gen_random_uuid(); ux uuid:=gen_random_uuid();
 corr uuid; gcorr uuid; ucorr uuid; stopid uuid:=gen_random_uuid(); adj uuid:=gen_random_uuid();
 f bytea:=decode(repeat('ad',32),'hex'); net bytea:=decode(repeat('bd',32),'hex'); h bytea;
 m date:=date_trunc('month',now() at time zone 'UTC')::date; d date:=(now() at time zone 'UTC')::date;
 old_ts timestamptz:=statement_timestamp()-interval '16 minutes';
 raw text:='{"version":"incident-fixture-v1","models":{"mock":{"maxInputTokens":100,"inputMicrousdPerMillion":1000000,"cachedInputMicrousdPerMillion":500000,"outputMicrousdPerMillion":2000000,"responseModels":["mock-1"]}}}';
 role_name text; sig text; r jsonb; snap jsonb;
begin
 -- Older deployments cannot call the legacy unfenced interfaces even with service-role access.
 foreach role_name in array array['anon','authenticated','service_role'] loop
  foreach sig in array array[
    'public.stepwise_authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea)',
    'public.stepwise_record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text)',
    'stepwise_usage.stop_paid_ai(uuid,text)',
    'stepwise_usage.adjust_ai_receipt(uuid,uuid,bigint,text)',
    'stepwise_usage.recover_ai_request(uuid,uuid,boolean)'] loop
   if has_function_privilege(role_name,sig,'EXECUTE') then raise exception 'legacy/operator privilege exposed: % %',role_name,sig; end if;
  end loop;
 end loop;
 insert into auth.users(id,email) values(u,'incident-fixture@example.invalid');
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,5000);
 insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values(m,2000);
 h:=stepwise_usage.register_ai_pricing_policy(raw);
 update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='incident-fixture-v1',policy_sha256=h where singleton;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,500)->>'decision' is distinct from 'reserved' then raise exception 'fixture reserve assertion 1';end if;
 if public.stepwise_transition_usage('reserve',u,unknown_key,'ai_message',f,500)->>'decision' is distinct from 'reserved' then raise exception 'fixture reserve assertion 2';end if;
 if public.stepwise_transition_usage('reserve',u,spare,'ai_message',f,500)->>'decision' is distinct from 'reserved' then raise exception 'fixture reserve assertion 3';end if;
 if public.stepwise_transition_anonymous_usage('reserve',guest,g,'ai_message',f,net,d,500)->>'decision' is distinct from 'reserved' then raise exception 'fixture reserve assertion 4';end if;
 if public.stepwise_transition_anonymous_usage('reserve',guest,gs,'ai_message',f,net,d,500)->>'decision' is distinct from 'reserved' then raise exception 'fixture reserve assertion 5';end if;
 r:=public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,1,120,'openai','mock','incident-fixture-v1',h,ex,10);
 corr:=(r->>'client_request_id')::uuid;
 if r->>'decision' is distinct from 'authorized' or corr is null then raise exception 'registered dispatch';end if;
 r:=public.stepwise_authorize_ai_dispatch_v2('dispatch',u,unknown_key,false,'ai_message',f,1,120,'openai','mock','incident-fixture-v1',h,ux,10);
 ucorr:=(r->>'client_request_id')::uuid;
 if r->>'decision' is distinct from 'authorized' or ucorr is null then raise exception 'ambiguous dispatch';end if;
 r:=public.stepwise_authorize_ai_dispatch_v2('dispatch',guest,g,true,'ai_message',f,1,120,'openai','mock','incident-fixture-v1',h,gx,10);
 gcorr:=(r->>'client_request_id')::uuid;
 if r->>'decision' is distinct from 'authorized' or gcorr is null then raise exception 'guest dispatch';end if;
 if stepwise_usage.stop_paid_ai(stopid,'synthetic_test')->>'decision' is distinct from 'stopped' then raise exception 'stop/replay/conflict assertion 1';end if;
 if stepwise_usage.stop_paid_ai(stopid,'synthetic_test')->>'decision' is distinct from 'replay' then raise exception 'stop/replay/conflict assertion 2';end if;
 if stepwise_usage.stop_paid_ai(stopid,'manual_safety_stop')->>'decision' is distinct from 'conflict' then raise exception 'stop/replay/conflict assertion 3';end if;
 -- A stop prevents new admissions and new subcalls, not settlement of existing provider evidence.
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,spare,false,'ai_message',f,1,120,'openai','mock','incident-fixture-v1',h,ex,10)->>'decision' is distinct from 'disabled' then raise exception 'poststop dispatch not denied assertion 1';end if;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',guest,gs,true,'ai_message',f,1,120,'openai','mock','incident-fixture-v1',h,gx,10)->>'decision' is distinct from 'disabled' then raise exception 'poststop dispatch not denied assertion 2';end if;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,2,120,'openai','mock','incident-fixture-v1',h,ex,10)->>'decision' is distinct from 'disabled' then raise exception 'poststop dispatch not denied assertion 3';end if;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',guest,g,true,'ai_message',f,2,120,'openai','mock','incident-fixture-v1',h,gx,10)->>'decision' is distinct from 'disabled' then raise exception 'poststop dispatch not denied assertion 4';end if;
 begin perform public.stepwise_transition_usage('claim',u,spare,'ai_message',f,p_provider=>'openai',p_model=>'mock');raise exception 'legacy registered claim bypass';exception when invalid_parameter_value then null;end;
 begin perform public.stepwise_transition_anonymous_usage('claim',guest,gs,'ai_message',f,net,d,p_provider=>'openai',p_model=>'mock');raise exception 'legacy guest claim bypass';exception when invalid_parameter_value then null;end;
 if public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,29,20,2,5,'mock-1','incident-registered',ex,corr,'req-incident-registered')->>'decision' is distinct from 'recorded' then raise exception 'poststop receipt assertion 1';end if;
 if public.stepwise_record_ai_call_v2('record',guest,g,true,'ai_message',f,1,29,20,2,5,'mock-1','incident-guest',gx,gcorr,'req-incident-guest')->>'decision' is distinct from 'recorded' then raise exception 'poststop receipt assertion 2';end if;
 if public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,29,20,2,5,'mock-1','incident-registered',ex,corr,'req-incident-registered')->>'decision' is distinct from 'replay' then raise exception 'poststop receipt replay assertion 1';end if;
 if public.stepwise_record_ai_call_v2('record',guest,g,true,'ai_message',f,1,29,20,2,5,'mock-1','incident-guest',gx,gcorr,'req-incident-guest')->>'decision' is distinct from 'replay' then raise exception 'poststop receipt replay assertion 2';end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'completed' then raise exception 'poststop settle assertion 1';end if;
 if public.stepwise_transition_anonymous_usage('complete',guest,g,'ai_message',f,net,d,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'completed' then raise exception 'poststop settle assertion 2';end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'replay' then raise exception 'poststop settlement replay assertion 1';end if;
 if public.stepwise_transition_anonymous_usage('complete',guest,g,'ai_message',f,net,d,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'replay' then raise exception 'poststop settlement replay assertion 2';end if;
 if public.stepwise_transition_usage('release',u,spare,'ai_message',f)->>'decision' is distinct from 'released' then raise exception 'unused reservation release assertion 1';end if;
 if public.stepwise_transition_anonymous_usage('release',guest,gs,'ai_message',f,net,d)->>'decision' is distinct from 'released' then raise exception 'unused reservation release assertion 2';end if;
 if public.stepwise_transition_usage('uncertain',u,unknown_key,'ai_message',f)->>'decision' is distinct from 'uncertain' then raise exception 'ambiguous transition';end if;
 perform pg_temp.age_registered_fixture(u,unknown_key,old_ts);
 update stepwise_usage.usage_events set lease_expires_at=old_ts where user_id=u and request_id=unknown_key;
 update stepwise_usage.ai_call_receipts set authorized_at=old_ts where id=ucorr;
 if stepwise_usage.recover_ai_request(u,unknown_key,false)->>'decision' is distinct from 'evidence_required' then raise exception 'unknown spend was released';end if;
 if stepwise_usage.adjust_ai_receipt(adj,corr,5,'synthetic-invoice')->>'decision' is distinct from 'adjusted' then raise exception 'poststop adjustment idempotence assertion 1';end if;
 if stepwise_usage.adjust_ai_receipt(adj,corr,5,'synthetic-invoice')->>'decision' is distinct from 'replay' then raise exception 'poststop adjustment idempotence assertion 2';end if;
 if stepwise_usage.adjust_ai_receipt(adj,corr,6,'synthetic-invoice')->>'decision' is distinct from 'conflict' then raise exception 'poststop adjustment idempotence assertion 3';end if;
 snap:=stepwise_usage.ai_operations_snapshot(m);
 if (snap#>>'{current_gate,enabled}')::boolean is distinct from false
 or (snap#>>'{current_gate,guest_enabled}')::boolean is distinct from false
 or (select count(*) from stepwise_usage.ai_emergency_stop_log where id=stopid and prior_enabled and prior_guest_enabled)<>1
 or (select count(*) from stepwise_usage.ai_call_receipts)<>3
 or (select count(*) from stepwise_usage.ai_call_receipts where recorded_at is not null)<>2
 or (select sum(spent_microusd)=63 and sum(reserved_microusd)=500 from stepwise_usage.budget_windows) is not true
 or (select sum(spent_microusd)=29 and sum(reserved_microusd)=0 from stepwise_usage.anonymous_budget_windows) is not true
 or (select count(*) from stepwise_usage.ai_financial_adjustments where id=adj)<>1
 or (select count(*) from stepwise_usage.usage_events where user_id=u and request_id=unknown_key and status='uncertain' and dispatch_count=1)<>1
 then raise exception 'incident end-state invariant failed';end if;
end $$;
rollback;
\echo PASS: fully hardened incident containment, legacy rollback denial, post-stop settlement/replay, unresolved hold preservation and financial adjustment

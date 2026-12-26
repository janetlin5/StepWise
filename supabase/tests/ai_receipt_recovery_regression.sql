-- Rollback-only, synthetic receipt and recovery cases.
begin;
do $$
declare u uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); unused uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
 f bytea:=decode(repeat('ab',32),'hex'); h bytea:=decode(repeat('cd',32),'hex'); net bytea:=decode(repeat('ef',32),'hex');
 d date:=(now() at time zone 'UTC')::date; m date:=date_trunc('month',now() at time zone 'UTC')::date;
 old_ts timestamptz:=clock_timestamp()-interval '16 minutes';
 sig text:='public.stepwise_record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text)';
begin
 if has_function_privilege('anon',sig,'EXECUTE') or has_function_privilege('authenticated',sig,'EXECUTE') or not has_function_privilege('service_role',sig,'EXECUTE')
 or has_function_privilege('service_role','stepwise_usage.recover_ai_request(uuid,uuid,boolean)','EXECUTE')
 or has_function_privilege('service_role','stepwise_usage.write_ai_receipt(uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text,text,text)','EXECUTE')
 or has_table_privilege('service_role','stepwise_usage.ai_call_receipts','INSERT') or has_table_privilege('service_role','stepwise_usage.ai_call_receipts','SELECT') then raise exception 'receipt/recovery privileges'; end if;
 if exists(select from stepwise_usage.budget_windows) then raise exception 'fixture requires empty budget'; end if;
 insert into auth.users(id,email) values(u,'receipt-fixture@example.invalid');
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,3000);
 insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values(m,1000);
 update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='test',policy_sha256=h where singleton;
 if public.stepwise_transition_usage('reserve',u,unused,'ai_message',f,100)->>'decision' is distinct from 'reserved' then raise exception 'reserve unused'; end if;
 if stepwise_usage.recover_ai_request(u,unused,false)->>'decision' is distinct from 'not_stale' then raise exception 'fresh reserve recovered'; end if;
 update stepwise_usage.usage_events set created_at=old_ts where request_id=unused and user_id=u;
 if stepwise_usage.recover_ai_request(u,unused,false)->>'decision' is distinct from 'released' then raise exception 'stale unclaimed release'; end if;
 if stepwise_usage.recover_ai_request(u,unused,false)->>'decision' is distinct from 'replay' then raise exception 'release replay'; end if;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,300)->>'decision' is distinct from 'reserved' then raise exception 'reserve registered'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'authorized' then raise exception 'authorize'; end if;
 if public.stepwise_record_ai_call('record',u,k,false,'ai_message',f,2,20,10,0,5,'mock','r-not-dispatched')->>'decision' is distinct from 'missing_dispatch' then raise exception 'unadmitted receipt'; end if;
 begin
  perform public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>20,p_input_tokens=>10,p_output_tokens=>5);
  raise exception 'missing receipt settled';
 exception when check_violation then null; end;
 if public.stepwise_record_ai_call('record',u,k,false,'ai_message',f,1,20,10,2,5,'mock','registered-response')->>'decision' is distinct from 'recorded' then raise exception 'receipt'; end if;
 if public.stepwise_record_ai_call('record',u,k,false,'ai_message',f,1,20,10,2,5,'mock','registered-response')->>'decision' is distinct from 'replay' then raise exception 'receipt replay'; end if;
 if public.stepwise_record_ai_call('record',u,k,false,'ai_message',f,1,0,10,2,5,'mock','registered-response')->>'decision' is distinct from 'conflict' then raise exception 'receipt overwrite'; end if;
 begin
  perform public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>0,p_input_tokens=>10,p_output_tokens=>5);
  raise exception 'mismatched settlement';
 exception when check_violation then null; end;
 if stepwise_usage.recover_ai_request(u,k,false)->>'decision' is distinct from 'not_stale' then raise exception 'fresh processing recovered'; end if;
 update stepwise_usage.usage_events set created_at=old_ts,started_at=old_ts where request_id=k and user_id=u;
 update stepwise_usage.ai_call_receipts set authorized_at=old_ts,recorded_at=old_ts where registered_event_id=(select id from stepwise_usage.usage_events where request_id=k and user_id=u);
 if stepwise_usage.recover_ai_request(u,k,false)->>'decision' is distinct from 'completed' then raise exception 'receipt recovery'; end if;
 if stepwise_usage.recover_ai_request(u,k,false)->>'decision' is distinct from 'replay' then raise exception 'settlement replay'; end if;
 if (select actual_microusd=20 and recovery_action='receipt_settlement' from stepwise_usage.usage_events where request_id=k and user_id=u) is not true then raise exception 'receipt recovery audit'; end if;
 -- Guest exception: authenticated evidence must be explicit, not inferred from timeout.
 if public.stepwise_transition_anonymous_usage('reserve',s,g,'ai_message',f,net,d,300)->>'decision' is distinct from 'reserved' then raise exception 'reserve guest'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',s,g,true,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'authorized' then raise exception 'guest authorize'; end if;
 if stepwise_usage.write_ai_receipt(s,g,true,'ai_message',f,1,0,0,0,0,'mock',null,'operator','verified-no-charge')->>'decision' is distinct from 'not_stale' then raise exception 'fresh operator correction'; end if;
 -- Preserve network_day/budget_month constraints for the rare first 16 minutes of UTC month.
 if (old_ts at time zone 'UTC')::date=d then
  update stepwise_usage.anonymous_events set created_at=old_ts,started_at=old_ts where request_id=g;
  update stepwise_usage.ai_call_receipts set authorized_at=old_ts where anonymous_request_id=g;
  if stepwise_usage.recover_ai_request(s,g,true)->>'decision' is distinct from 'evidence_required' then raise exception 'unmeasured request released'; end if;
  if stepwise_usage.write_ai_receipt(s,g,true,'ai_message',f,1,0,0,0,0,'mock',null,'operator','verified-provider-no-charge')->>'decision' is distinct from 'recorded' then raise exception 'operator evidence'; end if;
  update stepwise_usage.ai_call_receipts set recorded_at=old_ts where anonymous_request_id=g;
  if stepwise_usage.recover_ai_request(s,g,true)->>'decision' is distinct from 'completed' then raise exception 'guest evidence recovery'; end if;
  if (select reserved_microusd=0 and spent_microusd=20 from stepwise_usage.budget_windows where month_start=m) is not true then raise exception 'global reconciliation'; end if;
  if (select reserved_microusd=0 and spent_microusd=0 from stepwise_usage.anonymous_budget_windows where month_start=m) is not true then raise exception 'guest reconciliation'; end if;
 end if;
end $$;
rollback;

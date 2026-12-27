-- Phase 1B.5: rollback-only synthetic operator/report regression. No provider calls.
begin;
\ir age_fixture.sql
do $$
declare u uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); hold uuid:=gen_random_uuid(); spare uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); guest uuid:=gen_random_uuid(); ex uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); corr uuid; gcorr uuid; hc uuid; stopid uuid:=gen_random_uuid();
 f bytea:=decode(repeat('ab',32),'hex'); h bytea; net bytea:=decode(repeat('ef',32),'hex');
 d date:=(now() at time zone 'UTC')::date; m date:=date_trunc('month',now() at time zone 'UTC')::date;
 raw text:='{"version":"ops-synthetic","models":{"mock":{"maxInputTokens":100,"inputMicrousdPerMillion":1000000,"cachedInputMicrousdPerMillion":500000,"outputMicrousdPerMillion":2000000,"responseModels":["mock-1"]}}}';
 result jsonb; snap jsonb; age_snap jsonb; age_month date; old_ts timestamptz:=statement_timestamp()-interval '16 minutes'; role_name text; signature text;
begin
 foreach role_name in array array['anon','authenticated','service_role'] loop
  foreach signature in array array['stepwise_usage.ai_operations_snapshot(date)','stepwise_usage.ai_reconciliation_queue(integer)','stepwise_usage.stop_paid_ai(uuid,text)','stepwise_usage.reject_stop_log_change()'] loop
   if has_function_privilege(role_name,signature,'EXECUTE') then raise exception 'operator function exposed: % %',role_name,signature; end if;
  end loop;
  if has_table_privilege(role_name,'stepwise_usage.ai_emergency_stop_log','SELECT') or has_table_privilege(role_name,'stepwise_usage.ai_emergency_stop_log','INSERT') then raise exception 'stop log exposed';end if;
 end loop;
 snap:=stepwise_usage.ai_operations_snapshot(m);
 if (snap#>>'{global,budget_configured}')::boolean is distinct from false or (snap#>>'{global,event_count}')::integer<>0 or (snap#>>'{current_gate,enabled}')::boolean is distinct from false or (snap#>>'{global,signals,budget_overrun}')::boolean is distinct from false then raise exception 'empty snapshot %',snap;end if;
 begin perform stepwise_usage.ai_operations_snapshot(m+1);raise exception 'invalid month accepted';exception when invalid_parameter_value then null;end;
 begin perform stepwise_usage.ai_reconciliation_queue(101);raise exception 'unbounded queue accepted';exception when invalid_parameter_value then null;end;
 insert into auth.users(id,email) values(u,'operations-fixture@example.invalid');
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,5000);
 insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values(m,2000);
 h:=stepwise_usage.register_ai_pricing_policy(raw);
 update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='ops-synthetic',policy_sha256=h where singleton;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,500)->>'decision' is distinct from 'reserved' then raise exception 'registered reserve';end if;
 result:=public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,1,120,'openai','mock','ops-synthetic',h,ex,10);corr:=(result->>'client_request_id')::uuid;
 if result->>'decision' is distinct from 'authorized' then raise exception 'registered dispatch';end if;
 if public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,29,20,2,5,'mock-1','ops-completion',ex,corr,'req-ops')->>'decision' is distinct from 'recorded' then raise exception 'registered receipt';end if;
 snap:=stepwise_usage.ai_operations_snapshot(m);
 if (snap#>>'{global,pending_reservation}')::bigint<>500 or (snap#>>'{global,pending_measured}')::bigint<>29 or (snap#>>'{global,spent_microusd}')::bigint<>0 or (snap#>>'{global,recoverable}')::integer<>0 then raise exception 'pending measured split %',snap;end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'completed' then raise exception 'registered settle';end if;
 if stepwise_usage.adjust_ai_receipt(gen_random_uuid(),corr,5,'synthetic-invoice')->>'decision' is distinct from 'adjusted' then raise exception 'registered adjustment';end if;
 if public.stepwise_transition_anonymous_usage('reserve',guest,g,'ai_message',f,net,d,500)->>'decision' is distinct from 'reserved' then raise exception 'guest reserve';end if;
 result:=public.stepwise_authorize_ai_dispatch_v2('dispatch',guest,g,true,'ai_message',f,1,120,'openai','mock','ops-synthetic',h,other,10);gcorr:=(result->>'client_request_id')::uuid;
 if result->>'decision' is distinct from 'authorized' then raise exception 'guest dispatch';end if;
 -- Output exceeds the approved cap and actual cost exceeds ceiling; record observed usage.
 if public.stepwise_record_ai_call_v2('record',guest,g,true,'ai_message',f,1,140,100,0,20,'mock-1','ops-guest',other,gcorr,null)->>'decision' is distinct from 'recorded' then raise exception 'guest receipt';end if;
 if public.stepwise_transition_anonymous_usage('complete',guest,g,'ai_message',f,net,d,p_actual=>140,p_input_tokens=>100,p_output_tokens=>20)->>'decision' is distinct from 'completed' then raise exception 'guest settle';end if;
 if stepwise_usage.adjust_ai_receipt(gen_random_uuid(),gcorr,-4,'synthetic-credit')->>'decision' is distinct from 'adjusted' then raise exception 'guest adjustment';end if;
 if public.stepwise_transition_usage('reserve',u,spare,'ai_message',f,200)->>'decision' is distinct from 'reserved' then raise exception 'spare reserve';end if;
 if public.stepwise_transition_usage('reserve',u,hold,'ai_message',f,300)->>'decision' is distinct from 'reserved' then raise exception 'held reserve';end if;
 result:=public.stepwise_authorize_ai_dispatch_v2('dispatch',u,hold,false,'ai_message',f,1,120,'openai','mock','ops-synthetic',h,other,10);hc:=(result->>'client_request_id')::uuid;
 if result->>'decision' is distinct from 'authorized' then raise exception 'held dispatch';end if;
 if public.stepwise_transition_usage('uncertain',u,hold,'ai_message',f)->>'decision' is distinct from 'uncertain' then raise exception 'uncertain transition';end if;
 if exists(select from stepwise_usage.ai_reconciliation_queue(100)) then raise exception 'fresh events entered queue';end if;
 perform pg_temp.age_registered_fixture(u,spare,old_ts);
 perform pg_temp.age_registered_fixture(u,hold,old_ts);
 update stepwise_usage.usage_events set lease_expires_at=old_ts where request_id=hold and user_id=u;
 age_month:=date_trunc('month',old_ts at time zone 'UTC')::date;
 update stepwise_usage.ai_call_receipts set authorized_at=old_ts where id=hc;
 snap:=stepwise_usage.ai_operations_snapshot(m);
 age_snap:=stepwise_usage.ai_operations_snapshot(age_month);
 if (snap#>>'{global,spent_microusd}')::bigint<>170 or (snap#>>'{guest,spent_microusd}')::bigint<>136 or (snap#>>'{global,completed_original}')::bigint<>169 or (snap#>>'{global,completed_adjustments}')::bigint<>1
 or (age_snap#>>'{global,pending_reservation}')::bigint<>500 or (age_snap#>>'{global,pending_unmeasured_ceiling}')::bigint<>120 or (age_snap#>>'{global,pending_measured}')::bigint<>0
 or (age_snap#>>'{global,reserved_difference}')::bigint<>0 or (snap#>>'{global,unattributed_spend}')::bigint<>0 or (snap#>>'{global,receipt_inconsistencies}')::bigint<>0
 or (age_snap#>>'{global,stale_pending}')::integer<>2 or (age_snap#>>'{global,recoverable}')::integer<>1 or (age_snap#>>'{global,stale_evidence_required}')::integer<>1
 or (snap#>>'{global,measured_overruns}')::integer<>1 or (snap#>>'{global,missing_provider_request_ids}')::integer<>1
 or (age_snap#>>'{global,signals,uncertain_usage}')::boolean is distinct from true or (snap#>>'{current_gate,policy_registered}')::boolean is distinct from true then raise exception 'incorrect combined snapshot %',snap;end if;
 if (select count(*) from stepwise_usage.ai_reconciliation_queue(1))<>1 or (select count(*) from stepwise_usage.ai_reconciliation_queue(100))<>2
 or not exists(select from stepwise_usage.ai_reconciliation_queue(100) q where q.request_id=hold and q.classification='operator_evidence_required')
 or not exists(select from stepwise_usage.ai_reconciliation_queue(100) q where q.request_id=spare and q.classification='recover_expired_reservation') then raise exception 'incorrect queue';end if;
 snap:=stepwise_usage.ai_operations_snapshot((m+interval '1 month')::date);
 if (snap#>>'{prior_month_backlog,prior_month_pending}')::integer<>2 or (snap#>>'{prior_month_backlog,prior_month_reserved}')::bigint<>500 then raise exception 'prior-month backlog missing';end if;
 -- Simulate aggregate inconsistencies and retained-history gap; report only, do not repair.
 update stepwise_usage.budget_windows set limit_microusd=case when age_month=m then 650 else 150 end,spent_microusd=spent_microusd+5,reserved_microusd=reserved_microusd+1 where month_start=m;
 snap:=stepwise_usage.ai_operations_snapshot(m);
 if (snap#>>'{global,signals,budget_overrun}')::boolean is distinct from true or (snap#>>'{global,signals,reservation_mismatch}')::boolean is distinct from true or (snap#>>'{global,signals,unattributed_spend_requires_review}')::boolean is distinct from true then raise exception 'anomalies not detected';end if;
 update stepwise_usage.budget_windows set limit_microusd=5000,spent_microusd=spent_microusd-5,reserved_microusd=reserved_microusd-1 where month_start=m;
 if stepwise_usage.stop_paid_ai(stopid,'synthetic_test')->>'decision' is distinct from 'stopped' then raise exception 'stop';end if;
 if stepwise_usage.stop_paid_ai(stopid,'synthetic_test')->>'decision' is distinct from 'replay' or stepwise_usage.stop_paid_ai(stopid,'manual_safety_stop')->>'decision' is distinct from 'conflict' then raise exception 'stop idempotency';end if;
 if (select count(*) from stepwise_usage.ai_emergency_stop_log where id=stopid and prior_enabled and prior_guest_enabled)<>1 then raise exception 'stop audit missing';end if;
 begin update stepwise_usage.ai_emergency_stop_log set reason='manual_safety_stop' where id=stopid;raise exception 'stop audit mutable';exception when check_violation then null;end;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,spare,false,'ai_message',f,1,120,'openai','mock','ops-synthetic',h,ex,10)->>'decision' is distinct from 'disabled' then raise exception 'stop failed to block';end if;
 if stepwise_usage.recover_ai_request(u,hold,false)->>'decision' is distinct from 'evidence_required' then raise exception 'unknown spend released';end if;
 if stepwise_usage.recover_next_ai_request()->>'decision' is distinct from 'released' then raise exception 'recovery during stop failed';end if;
 snap:=stepwise_usage.ai_operations_snapshot(m);
 if (snap#>>'{current_gate,enabled}')::boolean is distinct from false or (snap#>>'{current_gate,guest_enabled}')::boolean is distinct from false or (select reserved_microusd from stepwise_usage.budget_windows where month_start=age_month)<>300 then raise exception 'stop or recovery snapshot %',snap;end if;
end $$;
rollback;

-- Synthetic, rollback-only. No provider calls or real rates.
begin;
\ir age_fixture.sql
do $$
declare u uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); spare uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); guest uuid:=gen_random_uuid(); ex uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); corr uuid; gcorr uuid; adj uuid:=gen_random_uuid();
 f bytea:=decode(repeat('ab',32),'hex'); h bytea; net bytea:=decode(repeat('ef',32),'hex');
 d date:=(now() at time zone 'UTC')::date; m date:=date_trunc('month',now() at time zone 'UTC')::date;
 raw text:='{"version":"synthetic-v2","models":{"mock":{"maxInputTokens":100,"inputMicrousdPerMillion":1000000,"cachedInputMicrousdPerMillion":500000,"outputMicrousdPerMillion":2000000,"responseModels":["mock-1"]}}}';
 result jsonb; old_ts timestamptz:=clock_timestamp()-interval '16 minutes';
begin
 if has_function_privilege('service_role','stepwise_usage.transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text)','EXECUTE')
 or has_function_privilege('service_role','public.stepwise_authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea)','EXECUTE')
 or has_function_privilege('authenticated','public.stepwise_authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer)','EXECUTE')
 or has_function_privilege('service_role','stepwise_usage.register_ai_pricing_policy(text)','EXECUTE')
 or has_function_privilege('service_role','stepwise_usage.adjust_ai_receipt(uuid,uuid,bigint,text)','EXECUTE')
 or has_function_privilege('service_role','stepwise_usage.recover_next_ai_request()','EXECUTE')
 or has_table_privilege('service_role','stepwise_usage.ai_pricing_policies','SELECT')
 or has_table_privilege('service_role','stepwise_usage.ai_financial_adjustments','INSERT') then raise exception 'incorrect privileges'; end if;
 if exists(select from stepwise_usage.budget_windows) then raise exception 'requires empty fixture database'; end if;
 insert into auth.users(id,email) values(u,'fence-fixture@example.invalid');
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,5000);
 insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values(m,2000);
 h:=stepwise_usage.register_ai_pricing_policy(raw);
 if h is distinct from stepwise_usage.register_ai_pricing_policy(raw) then raise exception 'pricing replay'; end if;
 begin perform stepwise_usage.register_ai_pricing_policy(raw||' ');raise exception 'version silently overwritten';exception when unique_violation then null;end;
 begin update stepwise_usage.ai_pricing_policies set raw_policy=raw where policy_sha256=h;raise exception 'pricing mutable';exception when check_violation then null;end;
 update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='synthetic-v2',policy_sha256=h where singleton;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,500)->>'decision' is distinct from 'reserved' then raise exception 'reserve'; end if;
 begin perform public.stepwise_transition_usage('claim',u,k,'ai_message',f,p_provider=>'openai',p_model=>'mock');raise exception 'legacy claim';exception when invalid_parameter_value then null;end;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,1,119,'openai','mock','synthetic-v2',h,ex,10)->>'decision' is distinct from 'policy_unavailable' then raise exception 'underpriced dispatch'; end if;
 result:=public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,1,120,'openai','mock','synthetic-v2',h,ex,10);
 corr:=(result->>'client_request_id')::uuid;
 if result->>'decision' is distinct from 'authorized' or corr is null then raise exception 'fenced authorization: %',result; end if;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,2,120,'openai','mock','synthetic-v2',h,other,10)->>'decision' is distinct from 'invalid_state' then raise exception 'foreign execution'; end if;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,2,120,'openai','mock','synthetic-v2',h,ex,10)->>'decision' is distinct from 'invalid_state' then raise exception 'unmeasured previous call'; end if;
 if stepwise_usage.recover_ai_request(u,k,false)->>'decision' is distinct from 'active_execution' then raise exception 'active execution recovered'; end if;
 if public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,29,20,2,5,'mock-1','chatcmpl-fixture',other,corr,'req-fixture')->>'decision' is distinct from 'conflict' then raise exception 'foreign receipt';end if;
 begin perform public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,28,20,2,5,'mock-1','chatcmpl-fixture',ex,corr,'req-fixture');raise exception 'underpriced receipt';exception when check_violation then null;end;
 if public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,29,20,2,5,'mock-1','chatcmpl-fixture',ex,corr,'req-fixture')->>'decision' is distinct from 'recorded' then raise exception 'receipt';end if;
 if public.stepwise_record_ai_call_v2('record',u,k,false,'ai_message',f,1,29,20,2,5,'mock-1','chatcmpl-fixture',ex,corr,'req-fixture')->>'decision' is distinct from 'replay' then raise exception 'receipt replay';end if;
 perform pg_temp.age_registered_fixture(u,k,old_ts);
 update stepwise_usage.usage_events set lease_expires_at=old_ts where user_id=u and request_id=k;
 update stepwise_usage.ai_call_receipts set authorized_at=old_ts,recorded_at=old_ts where id=corr;
 if public.stepwise_authorize_ai_dispatch_v2('dispatch',u,k,false,'ai_message',f,2,120,'openai','mock','synthetic-v2',h,ex,10)->>'decision' is distinct from 'invalid_state' then raise exception 'expired execution reauthorized'; end if;
 if stepwise_usage.recover_next_ai_request()->>'decision' is distinct from 'completed' then raise exception 'recovery pump';end if;
 if stepwise_usage.adjust_ai_receipt(adj,corr,5,'synthetic-invoice')->>'decision' is distinct from 'adjusted' then raise exception 'adjustment';end if;
 if stepwise_usage.adjust_ai_receipt(adj,corr,5,'synthetic-invoice')->>'decision' is distinct from 'replay' then raise exception 'adjustment replay';end if;
 if stepwise_usage.adjust_ai_receipt(adj,corr,6,'synthetic-invoice')->>'decision' is distinct from 'conflict' then raise exception 'adjustment conflicting replay';end if;
 begin perform stepwise_usage.adjust_ai_receipt(gen_random_uuid(),corr,-35,'invalid-credit');raise exception 'negative cost';exception when check_violation then null;end;
 if (select sum(spent_microusd)=34 and sum(reserved_microusd)=0 from stepwise_usage.budget_windows) is not true then raise exception 'adjusted budget';end if;
 if (select actual_microusd=29 from stepwise_usage.ai_call_receipts where id=corr) is not true then raise exception 'original receipt altered';end if;
 if public.stepwise_transition_anonymous_usage('reserve',guest,g,'ai_message',f,net,d,500)->>'decision' is distinct from 'reserved' then raise exception 'guest reserve';end if;
 result:=public.stepwise_authorize_ai_dispatch_v2('dispatch',guest,g,true,'ai_message',f,1,120,'openai','mock','synthetic-v2',h,other,10);gcorr:=(result->>'client_request_id')::uuid;
 if result->>'decision' is distinct from 'authorized' then raise exception 'guest dispatch';end if;
 if public.stepwise_record_ai_call_v2('record',guest,g,true,'ai_message',f,1,29,20,2,5,'mock-1','chatcmpl-guest',other,gcorr,'req-guest')->>'decision' is distinct from 'recorded' then raise exception 'guest receipt';end if;
 if public.stepwise_transition_anonymous_usage('complete',guest,g,'ai_message',f,net,d,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision' is distinct from 'completed' then raise exception 'guest settle';end if;
 if stepwise_usage.adjust_ai_receipt(gen_random_uuid(),gcorr,-4,'synthetic-credit')->>'decision' is distinct from 'adjusted' then raise exception 'guest credit';end if;
 if (select spent_microusd=25 from stepwise_usage.anonymous_budget_windows where month_start=m) is not true or (select sum(spent_microusd)=59 from stepwise_usage.budget_windows) is not true then raise exception 'dual budget adjustment';end if;
 if stepwise_usage.recover_next_ai_request()->>'decision' is distinct from 'no_candidate' then raise exception 'unexpected candidate';end if;
end $$;
rollback;

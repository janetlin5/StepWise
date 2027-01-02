-- Rollback-only synthetic fixture. No paid provider calls or persistent gate changes.
begin;
do $$
declare
 u uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); gk uuid:=gen_random_uuid();
 d date:=(now() at time zone 'UTC')::date; m date:=date_trunc('month',now() at time zone 'UTC')::date;
 f bytea:=decode(repeat('ab',32),'hex'); h bytea:=decode(repeat('cd',32),'hex'); net bytea:=decode(repeat('ef',32),'hex');
 sig text:='public.stepwise_authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea)';
begin
 if not has_function_privilege('service_role',sig,'EXECUTE') or has_function_privilege('anon',sig,'EXECUTE') or has_function_privilege('authenticated',sig,'EXECUTE')
 or has_function_privilege('authenticated','stepwise_usage.authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea)','EXECUTE')
 or has_table_privilege('service_role','stepwise_usage.ai_dispatch_control','UPDATE') or has_table_privilege('service_role','stepwise_usage.ai_dispatch_control','SELECT')
 or has_table_privilege('anon','stepwise_usage.ai_dispatch_control','SELECT') then raise exception 'dispatch privileges'; end if;
 if not exists(select from stepwise_usage.ai_dispatch_control where singleton and not enabled and not guest_enabled and policy_sha256 is null) then raise exception 'default gate must be disabled'; end if;
 if exists(select from stepwise_usage.budget_windows) then raise exception 'fixture requires empty budgets'; end if;
 insert into auth.users(id,email) values(u,'dispatch-fixture@example.invalid');
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,1000);
 insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values(m,500);
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,300)->>'decision' is distinct from 'reserved' then raise exception 'registered reserve'; end if;
 if public.stepwise_transition_anonymous_usage('reserve',s,gk,'ai_message',f,net,d,300)->>'decision' is distinct from 'reserved' then raise exception 'guest reserve'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'disabled' then raise exception 'disabled master'; end if;
 if (select status from stepwise_usage.usage_events where request_id=k) is distinct from 'reserved' then raise exception 'denied dispatch claimed reservation'; end if;
 update stepwise_usage.ai_dispatch_control set enabled=true,policy_version='test',policy_sha256=h where singleton;
 if public.stepwise_authorize_ai_dispatch('dispatch',s,gk,true,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'disabled' then raise exception 'disabled guest'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,1,100,'openai','mock','test',f)->>'decision' is distinct from 'policy_unavailable' then raise exception 'digest mismatch'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,1,100,'openai','mock','wrong',h)->>'decision' is distinct from 'policy_unavailable' then raise exception 'version mismatch'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,2,100,'openai','mock','test',h)->>'decision' is distinct from 'invalid_state' then raise exception 'ordinal skip'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'authorized' then raise exception 'first dispatch'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'replay' then raise exception 'duplicate dispatch'; end if;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,2,201,'openai','mock','test',h)->>'decision' is distinct from 'limit_exceeded' then raise exception 'ceiling overflow'; end if;
 update stepwise_usage.budget_windows set limit_microusd=599 where month_start=m;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,2,100,'openai','mock','test',h)->>'decision' is distinct from 'budget_exceeded' then raise exception 'intervening global budget'; end if;
 update stepwise_usage.budget_windows set limit_microusd=1000 where month_start=m;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,2,100,'openai','mock','test',h)->>'decision' is distinct from 'authorized' then raise exception 'second dispatch'; end if;
 update stepwise_usage.ai_dispatch_control set guest_enabled=true where singleton;
 if public.stepwise_authorize_ai_dispatch('dispatch',s,gk,true,'ai_message',f,1,100,'openai','mock','test',h)->>'decision' is distinct from 'authorized' then raise exception 'guest dispatch'; end if;
 update stepwise_usage.anonymous_budget_windows set limit_microusd=299 where month_start=m;
 if public.stepwise_authorize_ai_dispatch('dispatch',s,gk,true,'ai_message',f,2,100,'openai','mock','test',h)->>'decision' is distinct from 'budget_exceeded' then raise exception 'intervening guest budget'; end if;
 update stepwise_usage.ai_dispatch_control set enabled=false where singleton;
 if public.stepwise_authorize_ai_dispatch('dispatch',u,k,false,'ai_message',f,3,100,'openai','mock','test',h)->>'decision' is distinct from 'disabled' then raise exception 'kill switch between calls'; end if;
 if (select dispatch_count=2 and dispatch_ceiling_microusd=200 and status='processing' from stepwise_usage.usage_events where request_id=k) is not true then raise exception 'registered dispatch accounting'; end if;
 if (select dispatch_count=1 and dispatch_ceiling_microusd=100 and status='processing' from stepwise_usage.anonymous_events where request_id=gk) is not true then raise exception 'guest dispatch accounting'; end if;
 if public.stepwise_record_ai_call('record',u,k,false,'ai_message',f,1,40,10,0,5,'mock','mock-registered-1')->>'decision' is distinct from 'recorded' then raise exception 'first receipt'; end if;
 if public.stepwise_record_ai_call('record',u,k,false,'ai_message',f,2,40,10,0,5,'mock','mock-registered-2')->>'decision' is distinct from 'recorded' then raise exception 'second receipt'; end if;
 if public.stepwise_record_ai_call('record',s,gk,true,'ai_message',f,1,40,10,0,5,'mock','mock-guest-1')->>'decision' is distinct from 'recorded' then raise exception 'guest receipt'; end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>80,p_input_tokens=>20,p_output_tokens=>10)->>'decision' is distinct from 'completed' then raise exception 'settlement while disabled'; end if;
 if public.stepwise_transition_anonymous_usage('complete',s,gk,'ai_message',f,net,d,p_actual=>40,p_input_tokens=>10,p_output_tokens=>5)->>'decision' is distinct from 'completed' then raise exception 'guest settlement while disabled'; end if;
 if (select reserved_microusd=0 and spent_microusd=120 from stepwise_usage.budget_windows where month_start=m) is not true then raise exception 'settlement invariant'; end if;
end $$;
rollback;

-- Atomic usage regression; all fixture data is rolled back.
begin;
insert into auth.users(id,email) values
 ('a0000000-0000-4000-8000-000000000071','usage71@example.invalid'),
 ('a0000000-0000-4000-8000-000000000072','usage72@example.invalid');
do $$ begin
 if exists(select from stepwise_usage.budget_windows) then raise exception 'fixture requires empty budget'; end if;
 if has_function_privilege('anon','public.stepwise_transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text)','EXECUTE') or
 has_function_privilege('authenticated','public.stepwise_transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text)','EXECUTE') or
 has_function_privilege('authenticated','stepwise_usage.transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text)','EXECUTE') then raise exception 'client RPC privilege'; end if;
end $$;
set local role service_role;
do $$ begin
 if public.stepwise_transition_usage('reserve','a0000000-0000-4000-8000-000000000071',gen_random_uuid(),'ai_message',decode(repeat('ab',32),'hex'),100)->>'decision' is distinct from 'budget_unavailable' then raise exception 'unconfigured budget admitted'; end if;
end $$;
reset role;
insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(date_trunc('month',now() at time zone 'UTC')::date,2500);
set local role service_role;
do $$
declare
 u uuid := 'a0000000-0000-4000-8000-000000000071'; v uuid := 'a0000000-0000-4000-8000-000000000072';
 k uuid := 'a0000000-0000-4000-8000-000000000073'; l uuid := 'a0000000-0000-4000-8000-000000000074';
 f bytea := decode(repeat('ab',32),'hex'); g bytea := decode(repeat('cd',32),'hex'); i integer;
begin
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,100)->>'decision' is distinct from 'reserved' then raise exception 'reserve'; end if;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,100)->>'decision' is distinct from 'replay' then raise exception 'reserve replay'; end if;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',g,100)->>'decision' is distinct from 'conflict' then raise exception 'fingerprint conflict'; end if;
 if public.stepwise_transition_usage('reserve',u,k,'upload_analysis',f,100)->>'decision' is distinct from 'conflict' then raise exception 'feature conflict'; end if;
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,101)->>'decision' is distinct from 'conflict' then raise exception 'estimate conflict'; end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>1,p_input_tokens=>1,p_output_tokens=>1)->>'decision' is distinct from 'invalid_state' then raise exception 'complete without claim'; end if;
 if public.stepwise_transition_usage('claim',u,k,'ai_message',f,p_provider=>'mock',p_model=>'mock')->>'decision' is distinct from 'claimed' then raise exception 'claim'; end if;
 if public.stepwise_transition_usage('claim',u,k,'ai_message',f,p_provider=>'mock',p_model=>'mock')->>'decision' is distinct from 'replay' then raise exception 'duplicate claim'; end if;
 if public.stepwise_transition_usage('release',u,k,'ai_message',f)->>'decision' is distinct from 'invalid_state' then raise exception 'claimed refund'; end if;
 if public.stepwise_transition_usage('uncertain',u,k,'ai_message',f)->>'decision' is distinct from 'uncertain' then raise exception 'uncertain'; end if;
 if public.stepwise_transition_usage('release',u,k,'ai_message',f)->>'decision' is distinct from 'invalid_state' then raise exception 'uncertain refund'; end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>200,p_input_tokens=>10,p_output_tokens=>20)->>'decision' is distinct from 'completed' then raise exception 'complete'; end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>200,p_input_tokens=>10,p_output_tokens=>20)->>'decision' is distinct from 'replay' then raise exception 'complete replay'; end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>201,p_input_tokens=>10,p_output_tokens=>20)->>'decision' is distinct from 'conflict' then raise exception 'settlement conflict'; end if;
 if public.stepwise_transition_usage('reserve',v,l,'upload_analysis',f,100)->>'decision' is distinct from 'reserved' then raise exception 'second user reserve'; end if;
 if public.stepwise_transition_usage('release',v,l,'upload_analysis',f)->>'decision' is distinct from 'released' then raise exception 'release'; end if;
 if public.stepwise_transition_usage('release',v,l,'upload_analysis',f)->>'decision' is distinct from 'replay' then raise exception 'release replay'; end if;
 for i in 1..19 loop
  if public.stepwise_transition_usage('reserve',u,gen_random_uuid(),'ai_message',f,100)->>'decision' is distinct from 'reserved' then raise exception 'quota reservation %',i; end if;
 end loop;
 if public.stepwise_transition_usage('reserve',u,gen_random_uuid(),'ai_message',f,100)->>'decision' is distinct from 'quota_exceeded' then raise exception 'quota bypass'; end if;
 if public.stepwise_transition_usage('reserve',v,gen_random_uuid(),'upload_analysis',f,401)->>'decision' is distinct from 'budget_exceeded' then raise exception 'budget bypass'; end if;
 if (select reserved_microusd from stepwise_usage.budget_windows) is distinct from 1900::bigint or (select spent_microusd from stepwise_usage.budget_windows) is distinct from 200::bigint then raise exception 'budget mismatch'; end if;
 if (select reserved_count from stepwise_usage.usage_counters where user_id=u and event_type='ai_message') is distinct from 19::bigint or (select consumed_count from stepwise_usage.usage_counters where user_id=u and event_type='ai_message') is distinct from 1::bigint then raise exception 'counter mismatch'; end if;
end $$;
-- A settled provider overage must not allow another reserved request to start.
do $$
declare u uuid:='a0000000-0000-4000-8000-000000000071'; k uuid; l uuid; f bytea:=decode(repeat('ab',32),'hex');
begin
 select request_id into k from stepwise_usage.usage_events where user_id=u and status='reserved' order by request_id limit 1;
 select request_id into l from stepwise_usage.usage_events where user_id=u and status='reserved' and request_id<>k order by request_id limit 1;
 if public.stepwise_transition_usage('claim',u,k,'ai_message',f,p_provider=>'mock',p_model=>'mock')->>'decision' is distinct from 'claimed' then raise exception 'claim before overage'; end if;
 if public.stepwise_transition_usage('complete',u,k,'ai_message',f,p_actual=>600,p_input_tokens=>1,p_output_tokens=>1)->>'decision' is distinct from 'completed' then raise exception 'overage settlement'; end if;
 if (select spent_microusd from stepwise_usage.budget_windows) is distinct from 800::bigint then raise exception 'overage unrecorded'; end if;
 if public.stepwise_transition_usage('claim',u,l,'ai_message',f,p_provider=>'mock',p_model=>'mock')->>'decision' is distinct from 'budget_exceeded' then raise exception 'claim after overage'; end if;
 if public.stepwise_transition_usage('release',u,l,'ai_message',f)->>'decision' is distinct from 'released' then raise exception 'blocked claim release'; end if;
end $$;
reset role;
do $$ begin
 begin
  delete from auth.users where id='a0000000-0000-4000-8000-000000000071';
  raise exception 'outstanding reservation deleted';
 exception when check_violation then null; end;
 delete from auth.users where id='a0000000-0000-4000-8000-000000000072';
 if exists(select from stepwise_usage.usage_events where user_id='a0000000-0000-4000-8000-000000000072') then raise exception 'settled user not deleted'; end if;
end $$;
set local role authenticated;
do $$ begin
 begin
  perform public.stepwise_transition_usage('reserve','a0000000-0000-4000-8000-000000000071',gen_random_uuid(),'ai_message',decode(repeat('ab',32),'hex'),1);
  raise exception 'client RPC succeeded';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'Atomic usage lifecycle regression passed (fixtures rolled back)' as result;

begin;
do $$
declare
 m date:=date_trunc('month',now() at time zone 'UTC')::date;
 d date:=(now() at time zone 'UTC')::date;
 s uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); r uuid:=gen_random_uuid();
 n bytea:=decode(repeat('ab',32),'hex'); f bytea:=decode(repeat('cd',32),'hex');
 result jsonb; i int; j uuid; other bytea;
begin
 if has_function_privilege('anon','public.stepwise_transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text)','EXECUTE') or
 has_function_privilege('authenticated','public.stepwise_transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text)','EXECUTE') or
 has_table_privilege('service_role','stepwise_usage.anonymous_events','INSERT') or
 has_table_privilege('anon','stepwise_usage.anonymous_events','SELECT') then raise exception 'anonymous privilege regression'; end if;
 result:=public.stepwise_transition_anonymous_usage('reserve',s,r,'ai_message',f,n,d,100);
 if result->>'decision'<>'budget_unavailable' then raise exception 'unseeded budget must fail: %',result; end if;
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,10000);
 insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values(m,1000);
 for i in 1..5 loop
  j:=case when i=1 then r else gen_random_uuid() end;
  result:=public.stepwise_transition_anonymous_usage('reserve',s,j,case when i=2 then 'upload_analysis' else 'ai_message' end,f,n,d,100);
  if result->>'decision'<>'reserved' or (result->>'used')::int<>i then raise exception 'admission %: %',i,result; end if;
 end loop;
 if public.stepwise_transition_anonymous_usage('reserve',s,r,'ai_message',f,n,d,100)->>'decision'<>'replay' then raise exception 'request replay'; end if;
 if public.stepwise_transition_anonymous_usage('reserve',s2,r,'ai_message',f,n,d,100)->>'decision'<>'conflict' then raise exception 'cross-session replay'; end if;
 if public.stepwise_transition_anonymous_usage('reserve',s,gen_random_uuid(),'practice_generation',f,n,d,100)->>'decision'<>'quota_exceeded' then raise exception 'five interaction shared quota'; end if;
 if public.stepwise_transition_anonymous_usage('reserve',s2,gen_random_uuid(),'ai_message',f,n,d,100)->>'decision'<>'network_limited' then raise exception 'network reset bypass'; end if;
 if public.stepwise_transition_anonymous_usage('claim',s,r,'ai_message',f,n,d,p_provider=>'openai',p_model=>'mock')->>'decision'<>'claimed' then raise exception 'claim'; end if;
 if public.stepwise_transition_anonymous_usage('release',s,r,'ai_message',f,n,d)->>'decision'<>'invalid_state' then raise exception 'claimed release'; end if;
 if public.stepwise_transition_anonymous_usage('uncertain',s,r,'ai_message',f,n,d)->>'decision'<>'uncertain' then raise exception 'uncertain'; end if;
 if (select reserved_microusd from stepwise_usage.anonymous_budget_windows where month_start=m)<>500 then raise exception 'uncertain hold'; end if;
 if public.stepwise_transition_anonymous_usage('complete',s,r,'ai_message',f,n,d,p_actual=>650,p_input_tokens=>42,p_output_tokens=>21)->>'decision'<>'completed' then raise exception 'settle'; end if;
 if public.stepwise_transition_anonymous_usage('complete',s,r,'ai_message',f,n,d,p_actual=>650,p_input_tokens=>42,p_output_tokens=>21)->>'decision'<>'replay' then raise exception 'settlement replay'; end if;
 if (select reserved_microusd=400 and spent_microusd=650 from stepwise_usage.anonymous_budget_windows where month_start=m) is not true or
 (select reserved_microusd=400 and spent_microusd=650 from stepwise_usage.budget_windows where month_start=m) is not true then raise exception 'dual budget accounting'; end if;
 other:=decode(repeat('ef',32),'hex');
 if public.stepwise_transition_anonymous_usage('reserve',s2,gen_random_uuid(),'ai_message',f,other,d,100)->>'decision'<>'budget_exceeded' then raise exception 'anonymous budget'; end if;
 select request_id into j from stepwise_usage.anonymous_events where session_id=s and status='reserved' limit 1;
 select event_type into strict result from (select to_jsonb(event_type) as event_type from stepwise_usage.anonymous_events where request_id=j) t;
 if public.stepwise_transition_anonymous_usage('claim',s,j,result#>>'{}',f,n,d,p_provider=>'openai',p_model=>'mock')->>'decision'<>'budget_exceeded' then raise exception 'claim budget recheck'; end if;
 if public.stepwise_transition_anonymous_usage('release',s,j,result#>>'{}',f,n,d)->>'decision'<>'released' then raise exception 'preclaim release'; end if;
 if (select reserved_microusd=300 and spent_microusd=650 from stepwise_usage.anonymous_budget_windows where month_start=m) is not true then raise exception 'release accounting'; end if;
 -- Seed only synthetic, already-released events within this rollback transaction to test the daily cap.
 insert into stepwise_usage.anonymous_events(request_id,session_id,network_digest,network_day,event_type,fingerprint,budget_month,estimated_microusd,status,created_at,settled_at,actual_microusd)
 select gen_random_uuid(),gen_random_uuid(),other,d,'ai_message',f,m,1,'released',
 greatest(d::timestamp at time zone 'UTC',clock_timestamp()-interval '2 minutes'),clock_timestamp(),0 from generate_series(1,15);
 if public.stepwise_transition_anonymous_usage('reserve',s2,gen_random_uuid(),'ai_message',f,other,d,1)->>'decision'<>'network_limited' then raise exception 'daily network cap'; end if;
 update stepwise_usage.budget_windows set limit_microusd=950 where month_start=m;
 if public.stepwise_transition_anonymous_usage('reserve',s2,gen_random_uuid(),'ai_message',f,decode(repeat('12',32),'hex'),d,1)->>'decision'<>'budget_exceeded' then raise exception 'global budget cap'; end if;
end $$;
rollback;

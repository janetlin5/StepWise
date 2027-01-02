-- Runs on disposable CI and managed staging; all fixture writes roll back.
begin;
do $test$
declare
  t text; r text; p text;
  a uuid := 'a0000000-0000-4000-8000-000000000061';
  b uuid := 'a0000000-0000-4000-8000-000000000062';
  k uuid := 'a0000000-0000-4000-8000-000000000063';
  d date := (now() at time zone 'UTC')::date;
  m date := date_trunc('month',now() at time zone 'UTC')::date;
  fp bytea := decode(repeat('ab',32),'hex');
begin
  if (select count(*) from stepwise_usage.entitlements where policy_version=1) <> 6
    or (select count(*) from stepwise_usage.entitlements where policy_version=1 and
      ((plan='free' and ((event_type='ai_message' and request_limit=20) or
       (event_type='upload_analysis' and request_limit=5) or
       (event_type='practice_generation' and request_limit=10))) or
       (plan='pro' and request_limit is null))) <> 6 then
    raise exception 'entitlements changed';
  end if;
  if to_regclass('public.usage_events') is not null then raise exception 'legacy path exposed'; end if;
  foreach t in array array['entitlements','usage_counters','budget_windows','usage_events'] loop
    if not (select relrowsecurity from pg_class where oid=('stepwise_usage.'||t)::regclass) then
      raise exception 'missing RLS: %',t;
    end if;
    foreach r in array array['anon','authenticated'] loop
      if has_schema_privilege(r,'stepwise_usage','USAGE') then raise exception 'schema accessible: %',r; end if;
      foreach p in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
        if has_table_privilege(r,'stepwise_usage.'||t,p) then raise exception 'client privilege: % % %',r,t,p; end if;
      end loop;
    end loop;
    if not has_table_privilege('service_role','stepwise_usage.'||t,'SELECT') then raise exception 'server read absent'; end if;
    foreach p in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
      if has_table_privilege('service_role','stepwise_usage.'||t,p) then raise exception 'premature server write: % %',t,p; end if;
    end loop;
  end loop;
  insert into auth.users(id,email) values (a,'usage61@example.invalid'),(b,'usage62@example.invalid');
  insert into stepwise_usage.usage_counters(user_id,event_type,window_kind,window_start)
    values (a,'ai_message','day',d),(b,'ai_message','day',d);
  insert into stepwise_usage.budget_windows(month_start,limit_microusd) values (m,1000000);
  insert into stepwise_usage.usage_events(user_id,event_type,request_id,request_fingerprint,policy_version,plan,window_kind,window_start,budget_month,estimated_microusd)
    values (a,'ai_message',k,fp,1,'free','day',d,m,100),
           (b,'ai_message',k,fp,1,'free','day',d,m,100);
  begin
    insert into stepwise_usage.usage_events(user_id,event_type,request_id,request_fingerprint,policy_version,plan,window_kind,window_start,budget_month,estimated_microusd)
      values (a,'ai_message',k,decode(repeat('cd',32),'hex'),1,'free','day',d,m,100);
    raise exception 'duplicate request accepted';
  exception when unique_violation then null; end;
  begin update stepwise_usage.usage_events set request_fingerprint=decode('ab','hex') where user_id=a; raise exception 'short fingerprint accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.usage_events set estimated_microusd=-1 where user_id=a; raise exception 'negative cost accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.usage_events set status='completed' where user_id=a; raise exception 'incomplete settlement accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.usage_events set status='uncertain' where user_id=a; raise exception 'uncertain without start accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.usage_events set status='released',settled_at=now() where user_id=a; raise exception 'release missing zero cost accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.usage_events set policy_version=99 where user_id=a; raise exception 'unknown policy accepted'; exception when foreign_key_violation then null; end;
  begin update stepwise_usage.usage_events set window_start=d-1 where user_id=a; raise exception 'wrong window accepted'; exception when check_violation or foreign_key_violation then null; end;
  begin update stepwise_usage.usage_counters set reserved_count=-1 where user_id=a; raise exception 'negative counter accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.budget_windows set spent_microusd=-1 where month_start=m; raise exception 'negative spend accepted'; exception when check_violation then null; end;
  begin update stepwise_usage.budget_windows set limit_microusd=0 where month_start=m; raise exception 'zero budget accepted'; exception when check_violation then null; end;
  begin insert into stepwise_usage.usage_counters(user_id,event_type,window_kind,window_start) values (gen_random_uuid(),'ai_message','day',d); raise exception 'orphan counter accepted'; exception when foreign_key_violation then null; end;
  update stepwise_usage.usage_events set status='processing',started_at=now() where user_id=a;
  update stepwise_usage.usage_events set status='uncertain' where user_id=a;
  update stepwise_usage.usage_events set status='completed',settled_at=now(),actual_microusd=200,input_tokens=10,output_tokens=20 where user_id=a;
  update stepwise_usage.usage_events set status='released',settled_at=now(),actual_microusd=0 where user_id=b;
  -- Cost history stays in aggregate when account data is removed.
  update stepwise_usage.budget_windows set spent_microusd=200 where month_start=m;
  delete from auth.users where id=a;
  if exists (select from stepwise_usage.usage_events where user_id=a) or exists (select from stepwise_usage.usage_counters where user_id=a) then raise exception 'account cascade failed'; end if;
  if (select spent_microusd from stepwise_usage.budget_windows where month_start=m) <> 200 then raise exception 'aggregate cost lost'; end if;
end $test$;
set local role authenticated;
do $$ begin
  begin perform 1 from stepwise_usage.usage_events; raise exception 'authenticated read succeeded'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform 1 from stepwise_usage.usage_events; raise exception 'anonymous read succeeded'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
do $$ begin
  if (select count(*) from stepwise_usage.entitlements) < 6 then raise exception 'server read failed'; end if;
  begin update stepwise_usage.budget_windows set spent_microusd=0; raise exception 'server write succeeded'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'Phase 1B.1 usage foundation regression passed (fixtures rolled back)' as result;

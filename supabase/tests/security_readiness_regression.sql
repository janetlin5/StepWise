-- Rollback-only, synthetic. No provider calls, no persistent writes.
begin;
do $$
declare u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); d date:=(clock_timestamp() at time zone 'UTC')::date; r text; i int; err_detail text;
begin
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(r,'stepwise_usage.write_user_daily','SELECT') or has_table_privilege(r,'stepwise_usage.write_global_daily','UPDATE') or has_function_privilege(r,'stepwise_usage.guard_non_ai_write()','EXECUTE') or has_function_privilege(r,'stepwise_usage.minimize_feedback()','EXECUTE') then raise exception 'write guard exposed: %',r;end if;
 end loop;
 if has_function_privilege('anon','public.stepwise_update_session_status(uuid,uuid,text)','EXECUTE') or has_function_privilege('authenticated','public.stepwise_update_session_status(uuid,uuid,text)','EXECUTE') or not has_function_privilege('service_role','public.stepwise_update_session_status(uuid,uuid,text)','EXECUTE') then raise exception 'status RPC privileges';end if;
 if exists(select from stepwise_usage.write_global_daily where day_utc=d) then raise exception 'fixture needs unused day';end if;
 insert into auth.users(id,email) values(u,'phase6-a@example.invalid'),(v,'phase6-b@example.invalid');
 insert into public.assignments(id,user_id,title) values(a,u,'synthetic assignment');
 insert into public.assignment_problems(user_id,assignment_id,question) values(u,a,'synthetic question');
 insert into public.learning_sessions(id,user_id) values(s,u);
 insert into public.sessions(id,user_id) values(s,u);
 insert into public.learning_sessions(id,user_id) values(t,u);
 insert into public.sessions(id,user_id) values(t,v);
 if public.stepwise_update_session_status(v,s,'completed')->>'decision' is distinct from 'not_found' then raise exception 'cross-user status update accepted';end if;
 if public.stepwise_update_session_status(u,t,'completed')->>'decision' is distinct from 'not_found' then raise exception 'split ownership accepted';end if;
 if public.stepwise_update_session_status(u,s,'completed')->>'decision' is distinct from 'updated' then raise exception 'status decision failed';end if;
 if (select status from public.learning_sessions where id=s) is distinct from 'completed' or (select completion_status from public.sessions where id=s) is distinct from 'completed' then raise exception 'atomic status update failed';end if;
 if public.stepwise_update_session_status(u,gen_random_uuid(),'completed')->>'decision' is distinct from 'not_found' then raise exception 'unknown session reported success';end if;
 begin insert into public.feedback_events(message) values('anonymous');raise exception 'anonymous feedback accepted';exception when insufficient_privilege then null;end;
 for i in 1..10 loop
  insert into public.feedback_events(user_id,message,category,page_url,context,browser)
   values(u,'synthetic','Bug','https://example.invalid/demo?token=secret','{"student":"synthetic"}','{"fingerprint":"synthetic"}');
 end loop;
 if exists(select from public.feedback_events where user_id=u and (context<>'{}'::jsonb or browser<>'{}'::jsonb or page_url<>'')) then raise exception 'diagnostic data persisted';end if;
 begin
  insert into public.feedback_events(user_id,message) values(u,'eleventh');
  raise exception 'user quota bypass';
 exception when raise_exception then
  get stacked diagnostics err_detail=pg_exception_detail;
  if err_detail is distinct from 'stepwise_write_limit' then raise;end if;
 end;
 if (select used from stepwise_usage.write_global_daily where day_utc=d and action='feedback')<>10 then raise exception 'rejected row consumed global quota';end if;
 insert into public.feedback_events(user_id,message,page_url) values(v,'valid','/demo');
 if (select used from stepwise_usage.write_global_daily where day_utc=d and action='feedback')<>11 then raise exception 'second account blocked';end if;
 update stepwise_usage.write_global_daily set used=1000 where day_utc=d and action='feedback';
 begin
  insert into public.feedback_events(user_id,message) values(v,'global denied');
  raise exception 'global quota bypass';
 exception when raise_exception then
  get stacked diagnostics err_detail=pg_exception_detail;
  if err_detail is distinct from 'stepwise_write_limit' then raise;end if;
 end;
 if (select used from stepwise_usage.write_user_daily where day_utc=d and action='feedback' and user_id=v)<>1 then raise exception 'global denial consumed user quota';end if;
 insert into public.sessions(id,user_id) values(s,u) on conflict(id) do nothing;
 if (select used from stepwise_usage.write_user_daily where day_utc=d and action='session' and user_id=u)<>1 then raise exception 'no-op upsert counted';end if;
 update public.feedback_events set user_id=null where user_id=u;
 if (select count(*) from public.feedback_events where user_id is null and message='[removed following account unlink]' and context='{}'::jsonb and browser='{}'::jsonb and page_url='')<>10 then raise exception 'unlink privacy scrub failed';end if;
 -- Direct authenticated browser reads are RLS-isolated on all owned fixture tables.
 perform set_config('request.jwt.claim.sub',v::text,true);
 execute 'set local role authenticated';
 if exists(select from public.assignments where id=a) or exists(select from public.assignment_problems where assignment_id=a) or exists(select from public.learning_sessions where id=s) or exists(select from public.sessions where id=s) then raise exception 'cross-owner read accepted';end if;
 begin insert into public.assignments(user_id,title) values(v,'direct browser insert');raise exception 'browser write accepted';exception when insufficient_privilege then null;end;
 execute 'reset role';
end $$;
rollback;

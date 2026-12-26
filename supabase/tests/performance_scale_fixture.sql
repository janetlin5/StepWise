-- Disposable synthetic CI only; never run against staging or production.
\set ON_ERROR_STOP on
do $$ begin
 if current_database()<>'stepwise_scale_test' then raise exception 'disposable database required';end if;
 if exists(select from auth.users) or exists(select from stepwise_usage.write_global_daily) then raise exception 'scale fixture requires empty database';end if;
end $$;
insert into auth.users(id,email)
select md5('scale-user-'||n)::uuid,'scale-'||n||'@example.invalid' from generate_series(1,124) n;
insert into auth.sessions(id,user_id)
select md5('scale-auth-'||n)::uuid,md5('scale-user-'||n)::uuid from generate_series(1,124) n;
-- 992 genuine successful writes, eight short of the existing 1,000 daily global assignment limit.
insert into public.assignments(id,user_id,title,created_at)
select md5('scale-assignment-'||n||'-'||i)::uuid,md5('scale-user-'||n)::uuid,'Synthetic assignment',now()-i*interval '1 minute'
from generate_series(1,124) n cross join generate_series(1,8) i;
insert into public.assignment_problems(id,user_id,assignment_id,problem_order,question,problem_text)
select md5('scale-problem-'||n||'-'||i||'-'||j)::uuid,md5('scale-user-'||n)::uuid,md5('scale-assignment-'||n||'-'||i)::uuid,j,'Synthetic question '||j,'Synthetic question '||j
from generate_series(1,124) n cross join generate_series(1,8) i cross join generate_series(1,2) j;
insert into public.learning_sessions(id,user_id,updated_at)
select md5('scale-session-'||n||'-'||i)::uuid,md5('scale-user-'||n)::uuid,now()-i*interval '1 minute'
from generate_series(1,124) n cross join generate_series(1,8) i;
insert into public.sessions(id,user_id) select id,user_id from public.learning_sessions;
insert into public.conversation_messages(user_id,session_id,role,content,created_at)
select md5('scale-user-'||n)::uuid,md5('scale-session-'||n||'-'||i)::uuid,case when j%2=0 then 'assistant' else 'user' end,'Synthetic message',now()-j*interval '1 second'
from generate_series(1,124) n cross join generate_series(1,8) i cross join generate_series(1,16) j;
analyze;
do $$
declare d date:=(clock_timestamp() at time zone 'UTC')::date;
begin
 if (select count(*) from public.assignments)<>992 or
    (select used from stepwise_usage.write_global_daily where day_utc=d and action='assignment') is distinct from 992 or
    (select sum(used) from stepwise_usage.write_user_daily where day_utc=d and action='assignment') is distinct from 992 or
    (select count(*) from public.assignment_problems)<>1984 or
    (select count(*) from public.learning_sessions)<>992 or
    (select count(*) from public.sessions)<>992 or
    (select count(*) from public.conversation_messages)<>15872 then raise exception 'scale fixture or counters mismatch';end if;
end $$;
-- Test session and owner isolation at representative row counts. Never delete a real account.
begin;
do $$
declare u uuid:=md5('scale-user-1')::uuid; v uuid:=md5('scale-user-2')::uuid; sess uuid:=md5('scale-auth-1')::uuid;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',sess,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 if public.stepwise_session_active() is distinct from true
 or (select count(*) from public.assignments)<>8
 or (select count(*) from public.learning_sessions)<>8
 or (select count(*) from public.conversation_messages)<>128
 or exists(select from public.assignments where user_id=v)
 or exists(select from public.conversation_messages where user_id=v)
 then raise exception 'scaled ownership or live session boundary failed';end if;
 execute 'reset role';
 delete from auth.sessions where id=sess;
 execute 'set local role authenticated';
 if public.stepwise_session_active() is distinct from false or exists(select from public.assignments) or exists(select from public.conversation_messages) then raise exception 'scaled revocation failed';end if;
 execute 'reset role';
end $$;
rollback;

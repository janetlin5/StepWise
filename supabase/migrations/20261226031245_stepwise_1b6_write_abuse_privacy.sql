-- Phase 1B.6: bounded non-AI writes and privacy-minimized feedback.
create table stepwise_usage.write_user_daily (
 day_utc date not null,action text not null check(action in ('assignment','assignment_problem','feedback','learning_session','session')),
 user_id uuid not null references auth.users(id) on delete cascade,
 used integer not null check(used>0),
 primary key(day_utc,action,user_id)
);
create index write_user_daily_user_idx on stepwise_usage.write_user_daily(user_id);
create table stepwise_usage.write_global_daily (
 day_utc date not null,action text not null check(action in ('assignment','assignment_problem','feedback','learning_session','session')),
 used integer not null check(used>0),
 primary key(day_utc,action)
);
alter table stepwise_usage.write_user_daily enable row level security;
alter table stepwise_usage.write_global_daily enable row level security;
revoke all on stepwise_usage.write_user_daily,stepwise_usage.write_global_daily from public,anon,authenticated,service_role;
-- AFTER INSERT counts real writes, not ON CONFLICT DO NOTHING.
-- Global then user lock order within an action; failed insert rolls back both counters.
create function stepwise_usage.guard_non_ai_write() returns trigger language plpgsql security definer set search_path='' as $$
declare d date:=(clock_timestamp() at time zone 'UTC')::date; a text; user_cap integer; global_cap integer; n integer;
begin
 if new.user_id is null then raise exception 'registered account required' using errcode='42501'; end if;
 case tg_table_name
  when 'assignments' then a:='assignment';user_cap:=30;global_cap:=1000;
  when 'assignment_problems' then a:='assignment_problem';user_cap:=150;global_cap:=10000;
  when 'feedback_events' then a:='feedback';user_cap:=10;global_cap:=1000;
  when 'learning_sessions' then a:='learning_session';user_cap:=60;global_cap:=3000;
  when 'sessions' then a:='session';user_cap:=60;global_cap:=3000;
  else raise exception 'unexpected write guard target' using errcode='22023';
 end case;
 insert into stepwise_usage.write_global_daily as g(day_utc,action,used) values(d,a,1)
 on conflict on constraint write_global_daily_pkey do update set used=g.used+1 where g.used<global_cap returning used into n;
 if not found then raise exception 'daily write capacity reached' using errcode='P0001',detail='stepwise_write_limit'; end if;
 insert into stepwise_usage.write_user_daily as u(day_utc,action,user_id,used) values(d,a,new.user_id,1)
 on conflict on constraint write_user_daily_pkey do update set used=u.used+1 where u.used<user_cap returning used into n;
 if not found then raise exception 'daily write limit reached' using errcode='P0001',detail='stepwise_write_limit'; end if;
 return new;
end $$;
revoke all on function stepwise_usage.guard_non_ai_write() from public,anon,authenticated,service_role;
create trigger guard_assignment_write after insert on public.assignments for each row execute function stepwise_usage.guard_non_ai_write();
create trigger guard_assignment_problem_write after insert on public.assignment_problems for each row execute function stepwise_usage.guard_non_ai_write();
create trigger guard_feedback_write after insert on public.feedback_events for each row execute function stepwise_usage.guard_non_ai_write();
create trigger guard_learning_session_write after insert on public.learning_sessions for each row execute function stepwise_usage.guard_non_ai_write();
create trigger guard_session_write after insert on public.sessions for each row execute function stepwise_usage.guard_non_ai_write();
-- Protect new feedback even if an older preview sends diagnostic blobs.
create function stepwise_usage.minimize_feedback() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.user_id is null then raise exception 'registered account required' using errcode='42501';end if;
 if length(btrim(new.message)) not between 1 and 2000 then raise exception 'invalid feedback message' using errcode='22023';end if;
 new.context:='{}'::jsonb;
 new.browser:='{}'::jsonb;
 if new.page_url is null or new.page_url not in ('/','/demo','/assignments','/dashboard','/assignments/new') then new.page_url:='';end if;
 if new.category not in ('Tutor response issue','Screenshot problem','Bug','Suggestion','Question','Other') then new.category:='Other';end if;
 return new;
end $$;
revoke all on function stepwise_usage.minimize_feedback() from public,anon,authenticated,service_role;
create trigger minimize_feedback before insert on public.feedback_events for each row execute function stepwise_usage.minimize_feedback();

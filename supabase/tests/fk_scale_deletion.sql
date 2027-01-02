-- Run only in the disposable synthetic benchmark database.
begin;
do $$
declare u uuid:=md5('fk-user-1')::uuid; v uuid:=md5('fk-user-2')::uuid;
 s uuid:=md5('fk-session-2-1')::uuid; p uuid:=md5('fk-problem-2-1')::uuid;
 tbl text;
begin
 if current_database()<>'stepwise_fk_test' then raise exception 'disposable database required'; end if;
 delete from auth.users where id=u;
 if exists(select from auth.users where id=u) or not exists(select from auth.users where id=v) then raise exception 'account deletion mismatch';end if;
 foreach tbl in array array['assignments','assignment_problems','learning_sessions','sessions','learning_memories','learning_signals','tutoring_summaries','practice_sets','practice_questions','practice_attempts','problem_attempts','problem_help_messages'] loop
  if (select count(*) from pg_class where oid=to_regclass('public.'||tbl))<>1 then raise exception 'missing table %',tbl;end if;
  declare removed bigint; retained bigint;
  begin
   execute format('select count(*) from public.%I where user_id=$1',tbl) into removed using u;
   execute format('select count(*) from public.%I where user_id=$1',tbl) into retained using v;
   if removed<>0 or retained=0 then raise exception 'cascade/isolation failure %',tbl; end if;
  end;
 end loop;
 if (select count(*) from public.feedback_events where user_id is null and message='[removed following account unlink]' and context='{}'::jsonb and browser='{}'::jsonb and page_url='')<>8
 or (select count(*) from public.feedback_events where user_id=v and message='Synthetic feedback')<>8
 or exists(select from stepwise_usage.write_user_daily where user_id=u) then raise exception 'privacy scrub/counter cascade failure';end if;
 delete from public.sessions where id=s;
 delete from public.learning_sessions where id=s;
 if (select count(*) from public.learning_memories where user_id=v and session_id is null)<>16
 or (select count(*) from public.learning_signals where user_id=v and session_id is null)<>16
 or (select count(*) from public.tutoring_summaries where user_id=v and session_id is null)<>16 then raise exception 'session unlink failure';end if;
 delete from public.assignment_problems where id=p;
 if not exists(select from public.practice_sets where id=md5('fk-set-'||p)::uuid and user_id=v and source_problem_id is null)
 or exists(select from public.problem_attempts where problem_id=p) or exists(select from public.problem_help_messages where problem_id=p) then raise exception 'source unlink/cascade failure';end if;
end $$;
rollback;
\echo PASS: scaled account cascade, feedback privacy scrub, unrelated account retention, session/source unlink

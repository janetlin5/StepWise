-- Disposable CI only. Exercise real auth-user cascade on synthetic data; rollback.
begin;
do $$
declare u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); fb uuid; other_fb uuid; m date:=date_trunc('month',now() at time zone 'UTC')::date; f bytea:=decode(repeat('ab',32),'hex');
begin
 insert into auth.users(id,email) values(u,'delete-a@example.invalid'),(v,'delete-b@example.invalid');
 insert into public.assignments(id,user_id,title) values(a,u,'synthetic');
 insert into public.assignment_problems(user_id,assignment_id,question) values(u,a,'synthetic');
 insert into public.learning_sessions(id,user_id) values(s,u);
 insert into public.sessions(id,user_id) values(s,u);
 insert into public.conversation_messages(session_id,user_id,role,content) values(s,u,'user','synthetic');
 insert into public.learning_memories(session_id,user_id,tutoring_summary) values(s,u,'synthetic');
 insert into public.learning_signals(session_id,user_id,signal_type) values(s,u,'synthetic');
 insert into public.tutoring_summaries(session_id,user_id,summary) values(s,u,'synthetic');
 insert into public.feedback_events(user_id,message) values(u,'synthetic to remove') returning id into fb;
 insert into public.feedback_events(user_id,message) values(v,'synthetic retain') returning id into other_fb;
 insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(m,1000);
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,100)->>'decision' is distinct from 'reserved' then raise exception 'reserve';end if;
 begin delete from auth.users where id=u;raise exception 'unsettled account deletion should block';exception when check_violation then null;end;
 if not exists(select from auth.users where id=u) or not exists(select from public.feedback_events where id=fb and user_id=u) then raise exception 'partial account deletion';end if;
 if public.stepwise_transition_usage('release',u,k,'ai_message',f)->>'decision' is distinct from 'released' then raise exception 'release';end if;
 delete from auth.users where id=u;
 if exists(select from public.assignments where id=a) or exists(select from public.assignment_problems where assignment_id=a) or exists(select from public.learning_sessions where id=s) or exists(select from public.sessions where id=s)
 or exists(select from public.conversation_messages where user_id=u) or exists(select from public.learning_memories where user_id=u) or exists(select from public.learning_signals where user_id=u) or exists(select from public.tutoring_summaries where user_id=u)
 or exists(select from stepwise_usage.write_user_daily where user_id=u) or exists(select from stepwise_usage.usage_events where user_id=u) then raise exception 'linked account data survived cascade';end if;
 if not exists(select from public.feedback_events where id=fb and user_id is null and message='[removed following account unlink]' and context='{}'::jsonb and browser='{}'::jsonb and page_url='') or not exists(select from public.feedback_events where id=other_fb and user_id=v and message='synthetic retain') then raise exception 'feedback privacy cascade';end if;
 if (select reserved_microusd from stepwise_usage.budget_windows where month_start=m)<>0 then raise exception 'orphan reservation';end if;
end $$;
rollback;

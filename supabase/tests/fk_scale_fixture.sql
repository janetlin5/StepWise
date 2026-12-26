-- Disposable synthetic CI only, no external services.
\set ON_ERROR_STOP on
do $$ begin
 if current_database() <> 'stepwise_fk_test' or exists(select from auth.users) then raise exception 'empty disposable database required'; end if;
end $$;
insert into auth.users(id,email)
select md5('fk-user-'||u)::uuid,'fk-'||u||'@example.invalid' from generate_series(1,100) u;
insert into public.assignments(id,user_id,title)
select md5('fk-assignment-'||u)::uuid,md5('fk-user-'||u)::uuid,'Synthetic assignment' from generate_series(1,100) u;
insert into public.assignment_problems(id,assignment_id,user_id,problem_order,question,problem_text)
select md5('fk-problem-'||u||'-'||s)::uuid,md5('fk-assignment-'||u)::uuid,md5('fk-user-'||u)::uuid,s,'Synthetic '||s,'Synthetic '||s from generate_series(1,100) u cross join generate_series(1,5) s;
insert into public.learning_sessions(id,user_id)
select md5('fk-session-'||u||'-'||s)::uuid,md5('fk-user-'||u)::uuid from generate_series(1,100) u cross join generate_series(1,5) s;
insert into public.sessions(id,user_id) select id,user_id from public.learning_sessions;
insert into public.feedback_events(user_id,message)
select md5('fk-user-'||u)::uuid,'Synthetic feedback' from generate_series(1,100) u cross join generate_series(1,8) x;
insert into public.learning_memories(user_id,session_id,tutoring_summary)
select user_id,id,'Synthetic memory' from public.sessions cross join generate_series(1,16);
insert into public.learning_signals(user_id,session_id,signal_type)
select user_id,id,'synthetic' from public.learning_sessions cross join generate_series(1,16);
insert into public.tutoring_summaries(user_id,session_id,summary)
select user_id,id,'Synthetic summary' from public.learning_sessions cross join generate_series(1,16);
insert into public.practice_sets(id,user_id,title,topic_tag,difficulty,num_questions,source_problem_id)
select md5('fk-set-'||id)::uuid,user_id,'Synthetic set','algebra',1,1,id from public.assignment_problems;
insert into public.practice_questions(id,user_id,practice_set_id,question_text,answer_json,solution_steps_json)
select md5('fk-question-'||id)::uuid,user_id,id,'Synthetic question','{}'::jsonb,'[]'::jsonb from public.practice_sets;
insert into public.practice_attempts(user_id,practice_question_id,attempt_text)
select user_id,id,'Synthetic attempt' from public.practice_questions cross join generate_series(1,16);
insert into public.problem_attempts(user_id,problem_id,attempt_text)
select user_id,id,'Synthetic attempt' from public.assignment_problems cross join generate_series(1,16);
insert into public.problem_help_messages(user_id,problem_id,role,content)
select user_id,id,'user','Synthetic help' from public.assignment_problems cross join generate_series(1,16);
analyze;

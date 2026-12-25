alter table public.assignment_problems add constraint assignment_problems_id_user_key unique(id,user_id);
alter table public.practice_sets add constraint practice_sets_id_user_key unique(id,user_id), add constraint practice_sets_source_owner_fk foreign key(source_problem_id,user_id) references public.assignment_problems(id,user_id) on delete set null(source_problem_id);
alter table public.problem_attempts add constraint problem_attempts_owner_fk foreign key(problem_id,user_id) references public.assignment_problems(id,user_id) on delete cascade;
alter table public.problem_help_messages add constraint problem_help_messages_owner_fk foreign key(problem_id,user_id) references public.assignment_problems(id,user_id) on delete cascade;
alter table public.practice_questions add column user_id uuid;
update public.practice_questions q set user_id=s.user_id from public.practice_sets s where s.id=q.practice_set_id;
alter table public.practice_questions alter column user_id set not null, add constraint practice_questions_id_user_key unique(id,user_id), add constraint practice_questions_set_owner_fk foreign key(practice_set_id,user_id) references public.practice_sets(id,user_id) on delete cascade;
alter table public.practice_attempts add constraint practice_attempts_owner_fk foreign key(practice_question_id,user_id) references public.practice_questions(id,user_id) on delete cascade;
create function stepwise_private.set_practice_question_owner() returns trigger language plpgsql security invoker set search_path='' as $$ begin
if new.user_id is null then select user_id into new.user_id from public.practice_sets where id=new.practice_set_id; end if;
return new; end $$;
revoke all on function stepwise_private.set_practice_question_owner() from public,anon,authenticated;
create trigger set_practice_question_owner before insert on public.practice_questions for each row execute function stepwise_private.set_practice_question_owner();
create function stepwise_private.prevent_owner_change() returns trigger language plpgsql security invoker set search_path='' as $$ begin
if new.user_id is distinct from old.user_id then raise exception 'Owner is immutable' using errcode='23514'; end if; return new; end $$;
revoke all on function stepwise_private.prevent_owner_change() from public,anon,authenticated;
do $$ declare t text; begin foreach t in array array['assignments','practice_sets','practice_questions','learning_sessions','sessions'] loop execute format('create trigger prevent_owner_change before update of user_id on public.%I for each row execute function stepwise_private.prevent_owner_change()',t); end loop; end $$;
drop index public.assignment_problems_assignment_question_key;
alter table public.assignment_problems drop column normalized_question;
alter table public.assignment_problems add column normalized_question text generated always as (btrim(question)) stored;
create unique index assignment_problems_assignment_question_key on public.assignment_problems(assignment_id,normalized_question);

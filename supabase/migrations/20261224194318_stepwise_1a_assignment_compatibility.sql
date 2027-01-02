alter table public.assignments add constraint assignments_id_user_id_key unique(id,user_id);
alter table public.assignment_problems add column user_id uuid references auth.users(id) on delete cascade, add column question text, add column attempt text, add column source text not null default 'manual', add column updated_at timestamptz not null default now();
update public.assignment_problems p set user_id=a.user_id,question=p.problem_text from public.assignments a where a.id=p.assignment_id;
alter table public.assignment_problems alter column user_id set not null, alter column question set not null, alter column problem_order drop default, add column normalized_question text generated always as (regexp_replace(lower(btrim(question)), '\s+', ' ', 'g')) stored, add constraint assignment_problems_owner_fk foreign key(assignment_id,user_id) references public.assignments(id,user_id) on delete cascade, add constraint assignment_problems_question_sync check(question=problem_text), add constraint assignment_problems_nonblank check(btrim(question)<>'');
create unique index assignment_problems_assignment_question_key on public.assignment_problems(assignment_id,normalized_question);
create index assignment_problems_user_created_idx on public.assignment_problems(user_id,created_at desc);
create index assignment_problems_assignment_created_idx on public.assignment_problems(assignment_id,created_at);
create function stepwise_private.sync_assignment_problem() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.assignment_id is distinct from old.assignment_id or new.user_id is distinct from old.user_id then raise exception 'Assignment ownership is immutable' using errcode='23514'; end if;
  if new.question is distinct from old.question and new.problem_text is not distinct from old.problem_text then new.problem_text:=new.question;
  elsif new.problem_text is distinct from old.problem_text and new.question is not distinct from old.question then new.question:=new.problem_text; end if;
  new.updated_at:=now();
 else
  perform 1 from public.assignments where id=new.assignment_id and user_id=new.user_id for update;
  if not found then raise exception 'Assignment owner mismatch' using errcode='23503'; end if;
  new.question:=coalesce(new.question,new.problem_text);
  new.problem_text:=coalesce(new.problem_text,new.question);
  if new.problem_order is null then select coalesce(max(problem_order),0)+1 into new.problem_order from public.assignment_problems where assignment_id=new.assignment_id; end if;
 end if;
 return new;
end $$;
revoke all on function stepwise_private.sync_assignment_problem() from public,anon,authenticated;
create trigger sync_assignment_problem before insert or update on public.assignment_problems for each row execute function stepwise_private.sync_assignment_problem();

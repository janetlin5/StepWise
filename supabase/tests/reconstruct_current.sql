-- Test-only reconstruction of the current hardened catalog. Not a production migration.

create schema stepwise_private;

revoke all on schema stepwise_private from public, anon, authenticated;

create type public.help_mode as enum ('hint','next_step','check_work','full_solution');

create table public."assignment_problems" (
  "id" uuid default gen_random_uuid() not null,
  "assignment_id" uuid not null,
  "problem_order" integer not null,
  "problem_text" text not null,
  "topic_tag" text,
  "difficulty" integer,
  "created_at" timestamp with time zone default now() not null,
  "user_id" uuid not null,
  "question" text not null,
  "attempt" text,
  "source" text default 'manual'::text not null,
  "updated_at" timestamp with time zone default now() not null,
  "normalized_question" text generated always as (btrim(question)) stored
);

create table public."assignments" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "title" text not null,
  "course" text default 'Algebra 1'::text not null,
  "due_date" date,
  "created_at" timestamp with time zone default now() not null
);

create table public."conversation_messages" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "session_id" uuid not null,
  "role" text not null,
  "content" text not null,
  "metadata" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."feedback_events" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid,
  "category" text default 'Other'::text not null,
  "message" text not null,
  "page_url" text default ''::text,
  "context" jsonb default '{}'::jsonb not null,
  "browser" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."learning_memories" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "session_id" uuid,
  "topic" text,
  "subtopic" text,
  "skill" text,
  "misconception" text,
  "mistake_pattern" text,
  "hint_level_needed" text,
  "tutoring_summary" text not null,
  "confidence_estimate" numeric,
  "created_at" timestamp with time zone default now() not null
);

create table public."learning_profiles" (
  "user_id" uuid not null,
  "profile" jsonb default '{}'::jsonb not null,
  "preferred_tutoring_style" text default 'guided hints'::text not null,
  "pacing_preference" text default 'balanced'::text not null,
  "independence_level" text default 'guided'::text not null,
  "hint_detail_preference" text default 'balanced'::text not null,
  "confidence_by_topic" jsonb default '{}'::jsonb not null,
  "recently_practiced_topics" text[] default '{}'::text[] not null,
  "evidence_count" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."learning_sessions" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "topic" text,
  "subtopic" text,
  "status" text default 'active'::text not null,
  "current_problem" text,
  "summary" text,
  "metadata" jsonb default '{}'::jsonb not null,
  "started_at" timestamp with time zone default now() not null,
  "ended_at" timestamp with time zone,
  "updated_at" timestamp with time zone default now() not null,
  "last_message_at" timestamp with time zone,
  "pinned_problem" text,
  "uploaded_assets" jsonb default '[]'::jsonb not null,
  "tutor_thread" jsonb default '{}'::jsonb not null,
  "completed_at" timestamp with time zone
);

create table public."learning_signals" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "session_id" uuid,
  "signal_type" text not null,
  "topic" text,
  "skill" text,
  "confidence" numeric,
  "metadata" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."practice_attempts" (
  "id" uuid default gen_random_uuid() not null,
  "practice_question_id" uuid not null,
  "user_id" uuid not null,
  "attempt_text" text not null,
  "is_correct" boolean,
  "feedback_json" jsonb,
  "created_at" timestamp with time zone default now() not null
);

create table public."practice_questions" (
  "id" uuid default gen_random_uuid() not null,
  "practice_set_id" uuid not null,
  "question_order" integer default 1 not null,
  "question_text" text not null,
  "answer_json" jsonb not null,
  "solution_steps_json" jsonb not null,
  "hints_json" jsonb default '[]'::jsonb not null,
  "common_mistakes_json" jsonb default '[]'::jsonb not null,
  "tags_json" jsonb default '[]'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "user_id" uuid not null
);

create table public."practice_sets" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "title" text not null,
  "topic_tag" text not null,
  "difficulty" integer not null,
  "num_questions" integer not null,
  "source_problem_id" uuid,
  "created_at" timestamp with time zone default now() not null
);

create table public."problem_attempts" (
  "id" uuid default gen_random_uuid() not null,
  "problem_id" uuid not null,
  "user_id" uuid not null,
  "attempt_text" text not null,
  "is_correct" boolean,
  "feedback_summary" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."problem_help_messages" (
  "id" uuid default gen_random_uuid() not null,
  "problem_id" uuid not null,
  "user_id" uuid not null,
  "role" text not null,
  "mode" "public"."help_mode",
  "content" text not null,
  "model" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."profiles" (
  "id" uuid not null,
  "email" text,
  "plan" text default 'free'::text not null,
  "subscription_status" text default 'inactive'::text,
  "assignments_created_count" integer default 0 not null,
  "practice_sets_created_count" integer default 0 not null,
  "help_messages_used_count" integer default 0 not null,
  "stripe_customer_id" text,
  "created_at" timestamp with time zone default now(),
  "updated_at" timestamp with time zone default now() not null
);

create table public."sessions" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "topic" text,
  "problem_text" text,
  "screenshot_url" text,
  "hints_used" integer default 0 not null,
  "completion_status" text default 'active'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."tutoring_summaries" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "session_id" uuid,
  "summary" text not null,
  "topics" text[] default '{}'::text[] not null,
  "skills" text[] default '{}'::text[] not null,
  "misconceptions" text[] default '{}'::text[] not null,
  "strengths" text[] default '{}'::text[] not null,
  "confidence_signal" text,
  "created_at" timestamp with time zone default now() not null,
  "structured_summary" jsonb default '{}'::jsonb not null
);

alter table public."assignment_problems" add constraint "assignment_problems_assignment_id_problem_order_key" UNIQUE (assignment_id, problem_order);

alter table public."assignment_problems" add constraint "assignment_problems_difficulty_check" CHECK (((difficulty >= 1) AND (difficulty <= 5)));

alter table public."assignment_problems" add constraint "assignment_problems_id_user_key" UNIQUE (id, user_id);

alter table public."assignment_problems" add constraint "assignment_problems_nonblank" CHECK ((btrim(question) <> ''::text));

alter table public."assignment_problems" add constraint "assignment_problems_pkey" PRIMARY KEY (id);

alter table public."assignment_problems" add constraint "assignment_problems_question_sync" CHECK ((question = problem_text));

alter table public."assignments" add constraint "assignments_id_user_id_key" UNIQUE (id, user_id);

alter table public."assignments" add constraint "assignments_pkey" PRIMARY KEY (id);

alter table public."conversation_messages" add constraint "conversation_messages_pkey" PRIMARY KEY (id);

alter table public."conversation_messages" add constraint "conversation_messages_role_check" CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text])));

alter table public."feedback_events" add constraint "feedback_events_pkey" PRIMARY KEY (id);

alter table public."learning_memories" add constraint "learning_memories_pkey" PRIMARY KEY (id);

alter table public."learning_profiles" add constraint "learning_profiles_pkey" PRIMARY KEY (user_id);

alter table public."learning_sessions" add constraint "learning_sessions_id_user_id_key" UNIQUE (id, user_id);

alter table public."learning_sessions" add constraint "learning_sessions_pkey" PRIMARY KEY (id);

alter table public."learning_signals" add constraint "learning_signals_pkey" PRIMARY KEY (id);

alter table public."practice_attempts" add constraint "practice_attempts_pkey" PRIMARY KEY (id);

alter table public."practice_questions" add constraint "practice_questions_id_user_key" UNIQUE (id, user_id);

alter table public."practice_questions" add constraint "practice_questions_pkey" PRIMARY KEY (id);

alter table public."practice_questions" add constraint "practice_questions_practice_set_id_question_order_key" UNIQUE (practice_set_id, question_order);

alter table public."practice_sets" add constraint "practice_sets_difficulty_check" CHECK (((difficulty >= 1) AND (difficulty <= 5)));

alter table public."practice_sets" add constraint "practice_sets_id_user_key" UNIQUE (id, user_id);

alter table public."practice_sets" add constraint "practice_sets_num_questions_check" CHECK (((num_questions >= 1) AND (num_questions <= 50)));

alter table public."practice_sets" add constraint "practice_sets_pkey" PRIMARY KEY (id);

alter table public."problem_attempts" add constraint "problem_attempts_pkey" PRIMARY KEY (id);

alter table public."problem_help_messages" add constraint "problem_help_messages_pkey" PRIMARY KEY (id);

alter table public."problem_help_messages" add constraint "problem_help_messages_role_check" CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text])));

alter table public."profiles" add constraint "profiles_check" CHECK (((assignments_created_count >= 0) AND (practice_sets_created_count >= 0) AND (help_messages_used_count >= 0)));

alter table public."profiles" add constraint "profiles_pkey" PRIMARY KEY (id);

alter table public."sessions" add constraint "sessions_id_user_id_key" UNIQUE (id, user_id);

alter table public."sessions" add constraint "sessions_pkey" PRIMARY KEY (id);

alter table public."tutoring_summaries" add constraint "tutoring_summaries_pkey" PRIMARY KEY (id);

alter table public."assignment_problems" add constraint "assignment_problems_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE;

alter table public."assignment_problems" add constraint "assignment_problems_owner_fk" FOREIGN KEY (assignment_id, user_id) REFERENCES assignments(id, user_id) ON DELETE CASCADE;

alter table public."assignment_problems" add constraint "assignment_problems_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."assignments" add constraint "assignments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."conversation_messages" add constraint "conversation_messages_session_id_fkey" FOREIGN KEY (session_id) REFERENCES learning_sessions(id) ON DELETE CASCADE;

alter table public."conversation_messages" add constraint "conversation_messages_session_id_user_id_fkey" FOREIGN KEY (session_id, user_id) REFERENCES learning_sessions(id, user_id) ON DELETE CASCADE;

alter table public."conversation_messages" add constraint "conversation_messages_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."feedback_events" add constraint "feedback_events_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table public."learning_memories" add constraint "learning_memories_session_id_fkey" FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL;

alter table public."learning_memories" add constraint "learning_memories_session_id_user_id_fkey" FOREIGN KEY (session_id, user_id) REFERENCES sessions(id, user_id) ON DELETE SET NULL (session_id);

alter table public."learning_memories" add constraint "learning_memories_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."learning_profiles" add constraint "learning_profiles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."learning_sessions" add constraint "learning_sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."learning_signals" add constraint "learning_signals_session_id_fkey" FOREIGN KEY (session_id) REFERENCES learning_sessions(id) ON DELETE SET NULL;

alter table public."learning_signals" add constraint "learning_signals_session_id_user_id_fkey" FOREIGN KEY (session_id, user_id) REFERENCES learning_sessions(id, user_id) ON DELETE SET NULL (session_id);

alter table public."learning_signals" add constraint "learning_signals_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."practice_attempts" add constraint "practice_attempts_owner_fk" FOREIGN KEY (practice_question_id, user_id) REFERENCES practice_questions(id, user_id) ON DELETE CASCADE;

alter table public."practice_attempts" add constraint "practice_attempts_practice_question_id_fkey" FOREIGN KEY (practice_question_id) REFERENCES practice_questions(id) ON DELETE CASCADE;

alter table public."practice_attempts" add constraint "practice_attempts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."practice_questions" add constraint "practice_questions_practice_set_id_fkey" FOREIGN KEY (practice_set_id) REFERENCES practice_sets(id) ON DELETE CASCADE;

alter table public."practice_questions" add constraint "practice_questions_set_owner_fk" FOREIGN KEY (practice_set_id, user_id) REFERENCES practice_sets(id, user_id) ON DELETE CASCADE;

alter table public."practice_sets" add constraint "practice_sets_source_owner_fk" FOREIGN KEY (source_problem_id, user_id) REFERENCES assignment_problems(id, user_id) ON DELETE SET NULL (source_problem_id);

alter table public."practice_sets" add constraint "practice_sets_source_problem_id_fkey" FOREIGN KEY (source_problem_id) REFERENCES assignment_problems(id) ON DELETE SET NULL;

alter table public."practice_sets" add constraint "practice_sets_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."problem_attempts" add constraint "problem_attempts_owner_fk" FOREIGN KEY (problem_id, user_id) REFERENCES assignment_problems(id, user_id) ON DELETE CASCADE;

alter table public."problem_attempts" add constraint "problem_attempts_problem_id_fkey" FOREIGN KEY (problem_id) REFERENCES assignment_problems(id) ON DELETE CASCADE;

alter table public."problem_attempts" add constraint "problem_attempts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."problem_help_messages" add constraint "problem_help_messages_owner_fk" FOREIGN KEY (problem_id, user_id) REFERENCES assignment_problems(id, user_id) ON DELETE CASCADE;

alter table public."problem_help_messages" add constraint "problem_help_messages_problem_id_fkey" FOREIGN KEY (problem_id) REFERENCES assignment_problems(id) ON DELETE CASCADE;

alter table public."problem_help_messages" add constraint "problem_help_messages_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."profiles" add constraint "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."sessions" add constraint "sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."tutoring_summaries" add constraint "tutoring_summaries_session_id_fkey" FOREIGN KEY (session_id) REFERENCES learning_sessions(id) ON DELETE SET NULL;

alter table public."tutoring_summaries" add constraint "tutoring_summaries_session_id_user_id_fkey" FOREIGN KEY (session_id, user_id) REFERENCES learning_sessions(id, user_id) ON DELETE SET NULL (session_id);

alter table public."tutoring_summaries" add constraint "tutoring_summaries_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX assignment_problems_assignment_created_idx ON public.assignment_problems USING btree (assignment_id, created_at);

CREATE UNIQUE INDEX assignment_problems_assignment_question_key ON public.assignment_problems USING btree (assignment_id, normalized_question);

CREATE INDEX assignment_problems_user_created_idx ON public.assignment_problems USING btree (user_id, created_at DESC);

CREATE INDEX assignments_user_id_idx ON public.assignments USING btree (user_id, created_at DESC);

CREATE INDEX conversation_messages_session_created_idx ON public.conversation_messages USING btree (session_id, created_at);

CREATE INDEX conversation_messages_user_created_idx ON public.conversation_messages USING btree (user_id, created_at DESC);

CREATE INDEX learning_memories_user_created_idx ON public.learning_memories USING btree (user_id, created_at DESC);

CREATE INDEX learning_memories_user_skill_idx ON public.learning_memories USING btree (user_id, skill);

CREATE INDEX learning_memories_user_topic_idx ON public.learning_memories USING btree (user_id, topic);

CREATE INDEX learning_sessions_user_updated_idx ON public.learning_sessions USING btree (user_id, updated_at DESC);

CREATE INDEX learning_signals_user_created_idx ON public.learning_signals USING btree (user_id, created_at DESC);

CREATE INDEX learning_signals_user_topic_idx ON public.learning_signals USING btree (user_id, topic);

CREATE INDEX practice_attempts_question_id_idx ON public.practice_attempts USING btree (practice_question_id, created_at);

CREATE INDEX practice_sets_user_id_idx ON public.practice_sets USING btree (user_id, created_at DESC);

CREATE INDEX problem_attempts_problem_id_idx ON public.problem_attempts USING btree (problem_id, created_at);

CREATE INDEX problem_help_messages_problem_id_idx ON public.problem_help_messages USING btree (problem_id, created_at);

CREATE INDEX sessions_user_created_idx ON public.sessions USING btree (user_id, created_at DESC);

CREATE INDEX sessions_user_status_idx ON public.sessions USING btree (user_id, completion_status);

CREATE INDEX tutoring_summaries_user_created_idx ON public.tutoring_summaries USING btree (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION stepwise_private.check_practice_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin if not exists(select 1 from public.practice_questions q join public.practice_sets s on s.id=q.practice_set_id where q.id=new.practice_question_id and s.user_id=new.user_id) then raise exception 'Practice ownership mismatch' using errcode='23514'; end if; return new; end $function$
;
revoke all on function stepwise_private."check_practice_owner"() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION stepwise_private.check_problem_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin if not exists(select 1 from public.assignment_problems p join public.assignments a on a.id=p.assignment_id where p.id=new.problem_id and a.user_id=new.user_id) then raise exception 'Problem ownership mismatch' using errcode='23514'; end if; return new; end $function$
;
revoke all on function stepwise_private."check_problem_owner"() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION stepwise_private.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ begin insert into public.profiles(id,email) values(new.id,new.email); return new; end $function$
;
revoke all on function stepwise_private."handle_new_user"() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION stepwise_private.prevent_owner_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin
if new.user_id is distinct from old.user_id then raise exception 'Owner is immutable' using errcode='23514'; end if; return new; end $function$
;
revoke all on function stepwise_private."prevent_owner_change"() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION stepwise_private.set_practice_question_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin
if new.user_id is null then select user_id into new.user_id from public.practice_sets where id=new.practice_set_id; end if;
return new; end $function$
;
revoke all on function stepwise_private."set_practice_question_owner"() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION stepwise_private.sync_assignment_problem()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;
revoke all on function stepwise_private."sync_assignment_problem"() from public,anon,authenticated;

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION stepwise_private.handle_new_user();

CREATE TRIGGER sync_assignment_problem BEFORE INSERT OR UPDATE ON public.assignment_problems FOR EACH ROW EXECUTE FUNCTION stepwise_private.sync_assignment_problem();

CREATE TRIGGER prevent_owner_change BEFORE UPDATE OF user_id ON public.assignments FOR EACH ROW EXECUTE FUNCTION stepwise_private.prevent_owner_change();

CREATE TRIGGER prevent_owner_change BEFORE UPDATE OF user_id ON public.learning_sessions FOR EACH ROW EXECUTE FUNCTION stepwise_private.prevent_owner_change();

CREATE TRIGGER enforce_practice_owner BEFORE INSERT OR UPDATE OF practice_question_id, user_id ON public.practice_attempts FOR EACH ROW EXECUTE FUNCTION stepwise_private.check_practice_owner();

CREATE TRIGGER prevent_owner_change BEFORE UPDATE OF user_id ON public.practice_questions FOR EACH ROW EXECUTE FUNCTION stepwise_private.prevent_owner_change();

CREATE TRIGGER set_practice_question_owner BEFORE INSERT ON public.practice_questions FOR EACH ROW EXECUTE FUNCTION stepwise_private.set_practice_question_owner();

CREATE TRIGGER prevent_owner_change BEFORE UPDATE OF user_id ON public.practice_sets FOR EACH ROW EXECUTE FUNCTION stepwise_private.prevent_owner_change();

CREATE TRIGGER enforce_problem_owner BEFORE INSERT OR UPDATE OF problem_id, user_id ON public.problem_attempts FOR EACH ROW EXECUTE FUNCTION stepwise_private.check_problem_owner();

CREATE TRIGGER enforce_problem_owner BEFORE INSERT OR UPDATE OF problem_id, user_id ON public.problem_help_messages FOR EACH ROW EXECUTE FUNCTION stepwise_private.check_problem_owner();

CREATE TRIGGER prevent_owner_change BEFORE UPDATE OF user_id ON public.sessions FOR EACH ROW EXECUTE FUNCTION stepwise_private.prevent_owner_change();

alter table public."assignment_problems" enable row level security;
revoke all on public."assignment_problems" from public,anon,authenticated;

alter table public."assignments" enable row level security;
revoke all on public."assignments" from public,anon,authenticated;

alter table public."conversation_messages" enable row level security;
revoke all on public."conversation_messages" from public,anon,authenticated;

alter table public."feedback_events" enable row level security;
revoke all on public."feedback_events" from public,anon,authenticated;

alter table public."learning_memories" enable row level security;
revoke all on public."learning_memories" from public,anon,authenticated;

alter table public."learning_profiles" enable row level security;
revoke all on public."learning_profiles" from public,anon,authenticated;

alter table public."learning_sessions" enable row level security;
revoke all on public."learning_sessions" from public,anon,authenticated;

alter table public."learning_signals" enable row level security;
revoke all on public."learning_signals" from public,anon,authenticated;

alter table public."practice_attempts" enable row level security;
revoke all on public."practice_attempts" from public,anon,authenticated;

alter table public."practice_questions" enable row level security;
revoke all on public."practice_questions" from public,anon,authenticated;

alter table public."practice_sets" enable row level security;
revoke all on public."practice_sets" from public,anon,authenticated;

alter table public."problem_attempts" enable row level security;
revoke all on public."problem_attempts" from public,anon,authenticated;

alter table public."problem_help_messages" enable row level security;
revoke all on public."problem_help_messages" from public,anon,authenticated;

alter table public."profiles" enable row level security;
revoke all on public."profiles" from public,anon,authenticated;

alter table public."sessions" enable row level security;
revoke all on public."sessions" from public,anon,authenticated;

alter table public."tutoring_summaries" enable row level security;
revoke all on public."tutoring_summaries" from public,anon,authenticated;

grant SELECT on public."assignment_problems" to authenticated;

grant DELETE on public."assignment_problems" to service_role;

grant INSERT on public."assignment_problems" to service_role;

grant REFERENCES on public."assignment_problems" to service_role;

grant SELECT on public."assignment_problems" to service_role;

grant TRIGGER on public."assignment_problems" to service_role;

grant TRUNCATE on public."assignment_problems" to service_role;

grant UPDATE on public."assignment_problems" to service_role;

grant SELECT on public."assignments" to authenticated;

grant DELETE on public."assignments" to service_role;

grant INSERT on public."assignments" to service_role;

grant REFERENCES on public."assignments" to service_role;

grant SELECT on public."assignments" to service_role;

grant TRIGGER on public."assignments" to service_role;

grant TRUNCATE on public."assignments" to service_role;

grant UPDATE on public."assignments" to service_role;

grant SELECT on public."conversation_messages" to authenticated;

grant DELETE on public."conversation_messages" to service_role;

grant INSERT on public."conversation_messages" to service_role;

grant REFERENCES on public."conversation_messages" to service_role;

grant SELECT on public."conversation_messages" to service_role;

grant TRIGGER on public."conversation_messages" to service_role;

grant TRUNCATE on public."conversation_messages" to service_role;

grant UPDATE on public."conversation_messages" to service_role;

grant DELETE on public."feedback_events" to service_role;

grant INSERT on public."feedback_events" to service_role;

grant REFERENCES on public."feedback_events" to service_role;

grant SELECT on public."feedback_events" to service_role;

grant TRIGGER on public."feedback_events" to service_role;

grant TRUNCATE on public."feedback_events" to service_role;

grant UPDATE on public."feedback_events" to service_role;

grant SELECT on public."learning_memories" to authenticated;

grant DELETE on public."learning_memories" to service_role;

grant INSERT on public."learning_memories" to service_role;

grant REFERENCES on public."learning_memories" to service_role;

grant SELECT on public."learning_memories" to service_role;

grant TRIGGER on public."learning_memories" to service_role;

grant TRUNCATE on public."learning_memories" to service_role;

grant UPDATE on public."learning_memories" to service_role;

grant SELECT on public."learning_profiles" to authenticated;

grant DELETE on public."learning_profiles" to service_role;

grant INSERT on public."learning_profiles" to service_role;

grant REFERENCES on public."learning_profiles" to service_role;

grant SELECT on public."learning_profiles" to service_role;

grant TRIGGER on public."learning_profiles" to service_role;

grant TRUNCATE on public."learning_profiles" to service_role;

grant UPDATE on public."learning_profiles" to service_role;

grant SELECT on public."learning_sessions" to authenticated;

grant DELETE on public."learning_sessions" to service_role;

grant INSERT on public."learning_sessions" to service_role;

grant REFERENCES on public."learning_sessions" to service_role;

grant SELECT on public."learning_sessions" to service_role;

grant TRIGGER on public."learning_sessions" to service_role;

grant TRUNCATE on public."learning_sessions" to service_role;

grant UPDATE on public."learning_sessions" to service_role;

grant SELECT on public."learning_signals" to authenticated;

grant DELETE on public."learning_signals" to service_role;

grant INSERT on public."learning_signals" to service_role;

grant REFERENCES on public."learning_signals" to service_role;

grant SELECT on public."learning_signals" to service_role;

grant TRIGGER on public."learning_signals" to service_role;

grant TRUNCATE on public."learning_signals" to service_role;

grant UPDATE on public."learning_signals" to service_role;

grant SELECT on public."practice_attempts" to authenticated;

grant DELETE on public."practice_attempts" to service_role;

grant INSERT on public."practice_attempts" to service_role;

grant REFERENCES on public."practice_attempts" to service_role;

grant SELECT on public."practice_attempts" to service_role;

grant TRIGGER on public."practice_attempts" to service_role;

grant TRUNCATE on public."practice_attempts" to service_role;

grant UPDATE on public."practice_attempts" to service_role;

grant SELECT on public."practice_questions" to authenticated;

grant DELETE on public."practice_questions" to service_role;

grant INSERT on public."practice_questions" to service_role;

grant REFERENCES on public."practice_questions" to service_role;

grant SELECT on public."practice_questions" to service_role;

grant TRIGGER on public."practice_questions" to service_role;

grant TRUNCATE on public."practice_questions" to service_role;

grant UPDATE on public."practice_questions" to service_role;

grant SELECT on public."practice_sets" to authenticated;

grant DELETE on public."practice_sets" to service_role;

grant INSERT on public."practice_sets" to service_role;

grant REFERENCES on public."practice_sets" to service_role;

grant SELECT on public."practice_sets" to service_role;

grant TRIGGER on public."practice_sets" to service_role;

grant TRUNCATE on public."practice_sets" to service_role;

grant UPDATE on public."practice_sets" to service_role;

grant SELECT on public."problem_attempts" to authenticated;

grant DELETE on public."problem_attempts" to service_role;

grant INSERT on public."problem_attempts" to service_role;

grant REFERENCES on public."problem_attempts" to service_role;

grant SELECT on public."problem_attempts" to service_role;

grant TRIGGER on public."problem_attempts" to service_role;

grant TRUNCATE on public."problem_attempts" to service_role;

grant UPDATE on public."problem_attempts" to service_role;

grant SELECT on public."problem_help_messages" to authenticated;

grant DELETE on public."problem_help_messages" to service_role;

grant INSERT on public."problem_help_messages" to service_role;

grant REFERENCES on public."problem_help_messages" to service_role;

grant SELECT on public."problem_help_messages" to service_role;

grant TRIGGER on public."problem_help_messages" to service_role;

grant TRUNCATE on public."problem_help_messages" to service_role;

grant UPDATE on public."problem_help_messages" to service_role;

grant SELECT on public."profiles" to authenticated;

grant DELETE on public."profiles" to service_role;

grant INSERT on public."profiles" to service_role;

grant REFERENCES on public."profiles" to service_role;

grant SELECT on public."profiles" to service_role;

grant TRIGGER on public."profiles" to service_role;

grant TRUNCATE on public."profiles" to service_role;

grant UPDATE on public."profiles" to service_role;

grant SELECT on public."sessions" to authenticated;

grant DELETE on public."sessions" to service_role;

grant INSERT on public."sessions" to service_role;

grant REFERENCES on public."sessions" to service_role;

grant SELECT on public."sessions" to service_role;

grant TRIGGER on public."sessions" to service_role;

grant TRUNCATE on public."sessions" to service_role;

grant UPDATE on public."sessions" to service_role;

grant SELECT on public."tutoring_summaries" to authenticated;

grant DELETE on public."tutoring_summaries" to service_role;

grant INSERT on public."tutoring_summaries" to service_role;

grant REFERENCES on public."tutoring_summaries" to service_role;

grant SELECT on public."tutoring_summaries" to service_role;

grant TRIGGER on public."tutoring_summaries" to service_role;

grant TRUNCATE on public."tutoring_summaries" to service_role;

grant UPDATE on public."tutoring_summaries" to service_role;

create policy "own_read" on public."assignment_problems" as PERMISSIVE for SELECT to "authenticated" using ((EXISTS ( SELECT 1
   FROM assignments a
  WHERE ((a.id = assignment_problems.assignment_id) AND (a.user_id = ( SELECT auth.uid() AS uid))))));

create policy "own_read" on public."assignments" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."conversation_messages" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."learning_memories" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."learning_profiles" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."learning_sessions" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."learning_signals" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."practice_attempts" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."practice_questions" as PERMISSIVE for SELECT to "authenticated" using ((EXISTS ( SELECT 1
   FROM practice_sets p
  WHERE ((p.id = practice_questions.practice_set_id) AND (p.user_id = ( SELECT auth.uid() AS uid))))));

create policy "own_read" on public."practice_sets" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."problem_attempts" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."problem_help_messages" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."profiles" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = id));

create policy "own_read" on public."sessions" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

create policy "own_read" on public."tutoring_summaries" as PERMISSIVE for SELECT to "authenticated" using ((( SELECT auth.uid() AS uid) = user_id));

-- Phase 1B.6G: support account cascades and session/source unlinking.
-- No changes to rows, constraints, policies, or privileges.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
create index feedback_events_user_fk_idx on public.feedback_events (user_id);
create index learning_memories_session_owner_idx on public.learning_memories (session_id, user_id);
create index learning_signals_session_owner_idx on public.learning_signals (session_id, user_id);
create index tutoring_summaries_session_owner_idx on public.tutoring_summaries (session_id, user_id);
create index practice_sets_source_owner_idx on public.practice_sets (source_problem_id, user_id);
create index practice_attempts_user_fk_idx on public.practice_attempts (user_id);
create index problem_attempts_user_fk_idx on public.problem_attempts (user_id);
create index problem_help_messages_user_fk_idx on public.problem_help_messages (user_id);
commit;

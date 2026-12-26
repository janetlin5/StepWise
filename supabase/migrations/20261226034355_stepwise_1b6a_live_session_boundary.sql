-- Phase 1B.6A: verified live-session boundary. No changes to Auth's managed tables.
create schema stepwise_auth;
revoke all on schema stepwise_auth from public,anon,authenticated,service_role;
grant usage on schema stepwise_auth to authenticated;
-- Private, no identity parameters: use only the verified request JWT claims from PostgREST.
-- SECURITY DEFINER is needed solely to check the otherwise private auth tables.
create function stepwise_auth.active_account_session() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); session_claim text:=auth.jwt()->>'session_id';
begin
 if actor is null or session_claim is null or session_claim !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false;end if;
 return exists(
  select 1 from auth.sessions s join auth.users u on u.id=s.user_id
  where s.id=session_claim::uuid and s.user_id=actor
    and (s.not_after is null or s.not_after>statement_timestamp())
    and not u.is_anonymous and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=statement_timestamp())
 );
end $$;
revoke all on function stepwise_auth.active_account_session() from public,anon,authenticated,service_role;
grant execute on function stepwise_auth.active_account_session() to authenticated;
-- A narrow invoker RPC which must be called using the verified user JWT, not a service key.
create function public.stepwise_session_active() returns boolean
language sql stable security invoker set search_path='' as $$
 select stepwise_auth.active_account_session()
$$;
revoke all on function public.stepwise_session_active() from public,anon,authenticated,service_role;
grant execute on function public.stepwise_session_active() to authenticated;
-- Restrictive policies are ANDed with existing owner-specific permissive policies.
-- Scalar subselect allows statement-level evaluation rather than per-row session checks.
do $$
declare table_name text;
begin
 foreach table_name in array array['assignment_problems','assignments','conversation_messages','learning_memories','learning_profiles','learning_sessions','learning_signals','practice_attempts','practice_questions','practice_sets','problem_attempts','problem_help_messages','profiles','sessions','tutoring_summaries'] loop
  execute format('create policy verified_live_session on public.%I as restrictive for select to authenticated using ((select stepwise_auth.active_account_session()))',table_name);
 end loop;
end $$;

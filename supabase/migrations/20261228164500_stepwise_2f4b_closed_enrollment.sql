-- Phase 2F.4B: additive, closed-by-default registration hook.
-- No student/identity information or invitation secret is collected.
-- Native Auth configuration is separately managed and must disable signup.
create schema stepwise_enrollment;
revoke all on schema stepwise_enrollment from public,anon,authenticated,service_role;
grant usage on schema stepwise_enrollment to supabase_auth_admin;

-- Before User Created: no creation path is approved yet, regardless of
-- claimed age, guardian approval, provider, or caller-supplied metadata.
-- This is deliberately constant, non-definer, and performs no writes/logging.
create function stepwise_enrollment.reject_unapproved_signup(event jsonb)
returns jsonb
language sql
stable
security invoker
set search_path=''
as $$
  select '{"error":{"http_code":403,"message":"StepWise enrollment is currently closed."}}'::jsonb
$$;
revoke all on function stepwise_enrollment.reject_unapproved_signup(jsonb) from public,anon,authenticated,service_role;
grant execute on function stepwise_enrollment.reject_unapproved_signup(jsonb) to supabase_auth_admin;
comment on function stepwise_enrollment.reject_unapproved_signup(jsonb) is
'Closed enrollment gate. Configure Supabase Before User Created hook separately. Never treat user metadata or email ownership as age or guardian verification.';

-- Disposable CI only. Exercise the exact hook with no real identity data.
begin;
do $$
declare r text; expected jsonb := '{"error":{"http_code":403,"message":"StepWise enrollment is currently closed."}}';
begin
 if current_database() not in ('stepwise_eligibility','stepwise_eligibility_replay') then raise exception 'disposable CI only'; end if;
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_schema_privilege(r,'stepwise_enrollment','USAGE,CREATE') or has_function_privilege(r,'stepwise_enrollment.reject_unapproved_signup(jsonb)','EXECUTE') then
   raise exception 'unexpected enrollment access: %',r;
  end if;
 end loop;
 if not has_schema_privilege('supabase_auth_admin','stepwise_enrollment','USAGE') or has_schema_privilege('supabase_auth_admin','stepwise_enrollment','CREATE') or not has_function_privilege('supabase_auth_admin','stepwise_enrollment.reject_unapproved_signup(jsonb)','EXECUTE') then raise exception 'hook role ACL';end if;
 if exists(select 1 from pg_proc where oid='stepwise_enrollment.reject_unapproved_signup(jsonb)'::regprocedure and (prosecdef or proisstrict)) then raise exception 'hook grants or null boundary';end if;
 if stepwise_enrollment.reject_unapproved_signup(null)<>expected then raise exception 'NULL must be denied';end if;
end $$;
set local role supabase_auth_admin;
do $$
declare payload jsonb; expected jsonb := '{"error":{"http_code":403,"message":"StepWise enrollment is currently closed."}}';
begin
 foreach payload in array array[
  '{}'::jsonb, '[]'::jsonb, 'null'::jsonb, 'null'::jsonb,
  '{"user":{"email":"synthetic@example.invalid","app_metadata":{"provider":"email"},"user_metadata":{"age":19,"guardian_confirmed":true,"invite":"forged"}}}'::jsonb,
  '{"user":{"app_metadata":{"provider":"google"},"user_metadata":{"email_verified":true,"age_band":"18_plus"}}}'::jsonb,
  '{"user":{"is_anonymous":true}}'::jsonb,
  '{"user":{"app_metadata":{"role":"admin"},"user_metadata":{"approved":true}}}'::jsonb,
  '{"user":{"invited_at":"2026-12-28T00:00:00Z"}}'::jsonb
 ] loop
  if stepwise_enrollment.reject_unapproved_signup(payload) is distinct from expected then raise exception 'hook accepted unapproved creation';end if;
 end loop;
 if stepwise_enrollment.reject_unapproved_signup(null) is distinct from expected then raise exception 'null allowed';end if;
end $$;
reset role;
do $$
begin
 if exists(select 1 from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'paid gate opened'; end if;
end $$;
rollback;

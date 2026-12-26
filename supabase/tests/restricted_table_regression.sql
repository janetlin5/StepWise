-- Run against both independently reconstructed paths. Fail if any direct browser permission appears.
begin;
do $$
declare tbl text; role_name text; oid_ oid;
begin
 foreach tbl in array array['public.feedback_events','stepwise_usage.ai_call_receipts','stepwise_usage.ai_dispatch_control','stepwise_usage.ai_emergency_stop_log','stepwise_usage.ai_financial_adjustments','stepwise_usage.ai_pricing_policies','stepwise_usage.anonymous_budget_windows','stepwise_usage.anonymous_events','stepwise_usage.budget_windows','stepwise_usage.entitlements','stepwise_usage.usage_counters','stepwise_usage.usage_events','stepwise_usage.write_global_daily','stepwise_usage.write_user_daily'] loop
  oid_ := to_regclass(tbl);
  if oid_ is null or not exists(select 1 from pg_class where oid=oid_ and relrowsecurity) or exists(select 1 from pg_policy where polrelid=oid_) then
   raise exception 'restricted table boundary drift: %',tbl;
  end if;
  foreach role_name in array array['anon','authenticated'] loop
   if has_table_privilege(role_name,oid_,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(role_name,oid_,'SELECT,INSERT,UPDATE,REFERENCES') then
    raise exception 'browser permission drift: % %',role_name,tbl;
   end if;
   execute format('set local role %I',role_name);
   begin
    execute format('select 1 from %s limit 1',tbl);
    raise exception 'unexpected direct read allowed: % %',role_name,tbl;
   exception when insufficient_privilege then null;
   end;
   execute 'reset role';
  end loop;
 end loop;
end $$;
rollback;
\echo PASS: all 14 restricted tables deny direct browser grants and reads for both roles

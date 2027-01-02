-- Test-only helpers for synthetic unsettled events. Included inside rollback-only
-- transactions in disposable CI; never applied as migrations.
create function pg_temp.age_registered_fixture(p_user uuid,p_request uuid,p_old timestamptz) returns void language plpgsql as $$
declare e stepwise_usage.usage_events%rowtype;
  new_month date:=date_trunc('month',p_old at time zone 'UTC')::date;
  new_window date;
begin
 if current_database() not in ('stepwise_test','stepwise_replay','stepwise_hardened','stepwise_hardened_replay') then raise exception 'disposable test only';end if;
 select * into strict e from stepwise_usage.usage_events where user_id=p_user and request_id=p_request;
 if e.status not in ('reserved','processing','uncertain') or p_old>=e.created_at then raise exception 'invalid fixture age';end if;
 new_window:=case when e.window_kind='day' then (p_old at time zone 'UTC')::date else new_month end;
 if new_window<>e.window_start then
  insert into stepwise_usage.usage_counters(user_id,event_type,window_kind,window_start) values(e.user_id,e.event_type,e.window_kind,new_window) on conflict do nothing;
  update stepwise_usage.usage_counters set reserved_count=reserved_count-1 where user_id=e.user_id and event_type=e.event_type and window_kind=e.window_kind and window_start=e.window_start;
  update stepwise_usage.usage_counters set reserved_count=reserved_count+1 where user_id=e.user_id and event_type=e.event_type and window_kind=e.window_kind and window_start=new_window;
 end if;
 if new_month<>e.budget_month then
  insert into stepwise_usage.budget_windows(month_start,limit_microusd) select new_month,limit_microusd from stepwise_usage.budget_windows where month_start=e.budget_month on conflict do nothing;
  update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd-e.estimated_microusd where month_start=e.budget_month;
  update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd+e.estimated_microusd where month_start=new_month;
 end if;
 update stepwise_usage.usage_events set created_at=p_old,started_at=case when e.started_at is null then null else p_old end,window_start=new_window,budget_month=new_month where id=e.id;
end $$;
create function pg_temp.age_guest_fixture(p_request uuid,p_old timestamptz) returns void language plpgsql as $$
declare e stepwise_usage.anonymous_events%rowtype;
 new_month date:=date_trunc('month',p_old at time zone 'UTC')::date;
begin
 if current_database() not in ('stepwise_test','stepwise_replay') then raise exception 'disposable test only';end if;
 select * into strict e from stepwise_usage.anonymous_events where request_id=p_request;
 if e.status not in ('reserved','processing','uncertain') or p_old>=e.created_at then raise exception 'invalid fixture age';end if;
 if new_month<>e.budget_month then
  insert into stepwise_usage.budget_windows(month_start,limit_microusd) select new_month,limit_microusd from stepwise_usage.budget_windows where month_start=e.budget_month on conflict do nothing;
  insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) select new_month,limit_microusd from stepwise_usage.anonymous_budget_windows where month_start=e.budget_month on conflict do nothing;
  update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd-e.estimated_microusd where month_start=e.budget_month;
  update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd+e.estimated_microusd where month_start=new_month;
  update stepwise_usage.anonymous_budget_windows set reserved_microusd=reserved_microusd-e.estimated_microusd where month_start=e.budget_month;
  update stepwise_usage.anonymous_budget_windows set reserved_microusd=reserved_microusd+e.estimated_microusd where month_start=new_month;
 end if;
 update stepwise_usage.anonymous_events set created_at=p_old,started_at=case when e.started_at is null then null else p_old end,network_day=(p_old at time zone 'UTC')::date,budget_month=new_month where request_id=p_request;
end $$;

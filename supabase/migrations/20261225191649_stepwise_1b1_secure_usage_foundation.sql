-- Phase 1B.1: additive, server-only usage foundation. No API activation.
-- Keep the legacy public.usage_events absent: old check-then-insert
-- callers must not see an empty ledger and silently bypass quotas.
create schema stepwise_usage;
revoke all on schema stepwise_usage from public, anon, authenticated, service_role;
grant usage on schema stepwise_usage to service_role;

create table stepwise_usage.entitlements (
  policy_version integer not null check (policy_version > 0),
  plan text not null check (plan in ('free','pro')),
  event_type text not null check (event_type in ('ai_message','upload_analysis','practice_generation')),
  window_kind text not null check (window_kind in ('day','month')),
  request_limit integer check (request_limit > 0),
  primary key (policy_version, plan, event_type, window_kind),
  unique (policy_version, plan, event_type),
  check ((event_type = 'practice_generation') = (window_kind = 'month'))
);

-- Preserve existing product entitlements. NULL is unlimited requests,
-- not unlimited spend. No global budget has been approved or activated.
insert into stepwise_usage.entitlements values
  (1,'free','ai_message','day',20),
  (1,'free','upload_analysis','day',5),
  (1,'free','practice_generation','month',10),
  (1,'pro','ai_message','day',null),
  (1,'pro','upload_analysis','day',null),
  (1,'pro','practice_generation','month',null);

create table stepwise_usage.usage_counters (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('ai_message','upload_analysis','practice_generation')),
  window_kind text not null check (window_kind in ('day','month')),
  window_start date not null,
  reserved_count bigint not null default 0 check (reserved_count >= 0),
  consumed_count bigint not null default 0 check (consumed_count >= 0),
  primary key (user_id,event_type,window_kind,window_start),
  check ((event_type = 'practice_generation') = (window_kind = 'month')),
  check (window_kind = 'day' or extract(day from window_start) = 1)
);

-- One global USD budget per UTC month; admin must explicitly provision it.
-- Actual spend can exceed estimates; never reject recording actual spend.
create table stepwise_usage.budget_windows (
  month_start date primary key check (extract(day from month_start) = 1),
  limit_microusd bigint not null check (limit_microusd > 0),
  reserved_microusd bigint not null default 0 check (reserved_microusd >= 0),
  spent_microusd bigint not null default 0 check (spent_microusd >= 0)
);

create table stepwise_usage.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null,
  request_id uuid not null,
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  policy_version integer not null,
  plan text not null,
  window_kind text not null,
  window_start date not null,
  budget_month date not null references stepwise_usage.budget_windows(month_start),
  status text not null default 'reserved' check (status in ('reserved','processing','completed','released','uncertain')),
  estimated_microusd bigint not null check (estimated_microusd >= 0),
  actual_microusd bigint check (actual_microusd >= 0),
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  provider text check (length(provider) between 1 and 64),
  model text check (length(model) between 1 and 128),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  settled_at timestamptz,
  unique (user_id,event_type,request_id),
  foreign key (policy_version,plan,event_type,window_kind)
    references stepwise_usage.entitlements(policy_version,plan,event_type,window_kind),
  foreign key (user_id,event_type,window_kind,window_start)
    references stepwise_usage.usage_counters(user_id,event_type,window_kind,window_start) on delete cascade,
  check (window_start = case window_kind when 'day' then (created_at at time zone 'UTC')::date
    when 'month' then date_trunc('month',created_at at time zone 'UTC')::date end),
  check (budget_month = date_trunc('month',created_at at time zone 'UTC')::date),
  check (started_at is null or started_at >= created_at),
  check (settled_at is null or settled_at >= coalesce(started_at,created_at)),
  check (
    (status = 'reserved' and started_at is null and settled_at is null and actual_microusd is null)
    or (status in ('processing','uncertain') and started_at is not null and settled_at is null and actual_microusd is null)
    or (status = 'completed' and started_at is not null and settled_at is not null and actual_microusd is not null)
    or (status = 'released' and started_at is null and settled_at is not null and actual_microusd is not distinct from 0::bigint)
  ),
  check (status = 'completed' or (input_tokens is null and output_tokens is null))
);
create index usage_events_counter_idx on stepwise_usage.usage_events(user_id,event_type,window_kind,window_start);
create index usage_events_entitlement_idx on stepwise_usage.usage_events(policy_version,plan,event_type,window_kind);
create index usage_events_budget_idx on stepwise_usage.usage_events(budget_month);
create index usage_events_unsettled_idx on stepwise_usage.usage_events(created_at)
  where status in ('reserved','processing','uncertain');

alter table stepwise_usage.entitlements enable row level security;
alter table stepwise_usage.usage_counters enable row level security;
alter table stepwise_usage.budget_windows enable row level security;
alter table stepwise_usage.usage_events enable row level security;
revoke all on all tables in schema stepwise_usage from public, anon, authenticated, service_role;
-- No client policies, no public RPC, no backend writes until 1B.2.
-- The next migration grants only the privileges its atomic RPCs need.
grant select on all tables in schema stepwise_usage to service_role;

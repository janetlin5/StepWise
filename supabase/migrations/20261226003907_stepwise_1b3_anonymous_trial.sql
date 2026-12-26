-- Anonymous trial: no account creation, no raw network addresses, no seeded spending.
create table stepwise_usage.anonymous_budget_windows (
 month_start date primary key references stepwise_usage.budget_windows(month_start),
 limit_microusd bigint not null check (limit_microusd > 0),
 reserved_microusd bigint not null default 0 check (reserved_microusd >= 0),
 spent_microusd bigint not null default 0 check (spent_microusd >= 0)
);
create table stepwise_usage.anonymous_events (
 request_id uuid primary key,
 session_id uuid not null,
 network_digest bytea not null check (octet_length(network_digest)=32),
 network_day date not null,
 event_type text not null check (event_type in ('ai_message','upload_analysis','practice_generation')),
 fingerprint bytea not null check (octet_length(fingerprint)=32),
 budget_month date not null references stepwise_usage.anonymous_budget_windows(month_start),
 estimated_microusd bigint not null check (estimated_microusd between 1 and 1000000000000),
 status text not null default 'reserved' check (status in ('reserved','processing','uncertain','completed','released')),
 created_at timestamptz not null,
 started_at timestamptz,
 settled_at timestamptz,
 provider text,
 model text,
 actual_microusd bigint check (actual_microusd >= 0),
 input_tokens bigint check (input_tokens >= 0),
 output_tokens bigint check (output_tokens >= 0),
 check (network_day=(created_at at time zone 'UTC')::date),
 check (budget_month=date_trunc('month',created_at at time zone 'UTC')::date),
 check (started_at is null or started_at >= created_at),
 check (settled_at is null or settled_at >= coalesce(started_at,created_at)),
 check ((status in ('reserved','released') and started_at is null and provider is null and model is null)
   or (status in ('processing','uncertain','completed') and started_at is not null and provider is not null and model is not null)),
 check ((status in ('reserved','processing','uncertain') and settled_at is null and actual_microusd is null and input_tokens is null and output_tokens is null)
   or (status='released' and settled_at is not null and actual_microusd=0 and actual_microusd is not null and input_tokens is null and output_tokens is null)
   or (status='completed' and settled_at is not null and actual_microusd is not null and input_tokens is not null and output_tokens is not null))
);
create index anonymous_events_session_idx on stepwise_usage.anonymous_events(session_id) where status <> 'released';
create index anonymous_events_network_idx on stepwise_usage.anonymous_events(network_day,network_digest,created_at);
alter table stepwise_usage.anonymous_budget_windows enable row level security;
alter table stepwise_usage.anonymous_events enable row level security;
revoke all on stepwise_usage.anonymous_budget_windows,stepwise_usage.anonymous_events from public,anon,authenticated,service_role;
grant select on stepwise_usage.anonymous_budget_windows,stepwise_usage.anonymous_events to service_role;

create function stepwise_usage.transition_anonymous_usage(
 p_action text,p_session_id uuid,p_request_id uuid,p_event_type text,p_fingerprint bytea,
 p_network_digest bytea,p_network_day date,p_estimate bigint default null,p_actual bigint default null,
 p_input_tokens bigint default null,p_output_tokens bigint default null,p_provider text default null,p_model text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 e stepwise_usage.anonymous_events%rowtype;
 b stepwise_usage.budget_windows%rowtype;
 a stepwise_usage.anonymous_budget_windows%rowtype;
 ts timestamptz;
 m date;
 d date;
 used_count bigint;
begin
 if p_action is null or p_action not in ('reserve','claim','complete','release','uncertain')
 or p_session_id is null or p_request_id is null or p_event_type is null
 or p_event_type not in ('ai_message','upload_analysis','practice_generation')
 or p_fingerprint is null or octet_length(p_fingerprint)<>32
 or p_network_digest is null or octet_length(p_network_digest)<>32 or p_network_day is null then
  raise exception 'invalid anonymous request' using errcode='22023';
 end if;
 -- Distinct lock namespaces, consistently acquired before global and demo budget rows.
 perform pg_catalog.pg_advisory_xact_lock(701,pg_catalog.hashtext(p_request_id::text));
 perform pg_catalog.pg_advisory_xact_lock(702,pg_catalog.hashtext(p_session_id::text));
 select * into e from stepwise_usage.anonymous_events where request_id=p_request_id for update;
 if found then
  if e.session_id<>p_session_id or e.event_type<>p_event_type or e.fingerprint<>p_fingerprint then
   return jsonb_build_object('decision','conflict');
  end if;
  if p_action='reserve' then
   return jsonb_build_object('decision',case when e.estimated_microusd is distinct from p_estimate then 'conflict' else 'replay' end,'status',e.status);
  end if;
 elsif p_action<>'reserve' then return jsonb_build_object('decision','not_found');
 end if;
 if p_action='reserve' then
  if p_estimate is null or p_estimate not between 1 and 1000000000000 then raise exception 'invalid estimate' using errcode='22023'; end if;
  ts:=clock_timestamp(); m:=date_trunc('month',ts at time zone 'UTC')::date; d:=(ts at time zone 'UTC')::date;
  select * into b from stepwise_usage.budget_windows where month_start=m for update;
  if not found then return jsonb_build_object('decision','budget_unavailable'); end if;
  select * into a from stepwise_usage.anonymous_budget_windows where month_start=m for update;
  if not found then return jsonb_build_object('decision','budget_unavailable'); end if;
  ts:=clock_timestamp();
  if d<>(ts at time zone 'UTC')::date or p_network_day<>d then return jsonb_build_object('decision','expired'); end if;
  select count(*) into used_count from stepwise_usage.anonymous_events where session_id=p_session_id and status<>'released';
  if used_count>=5 then return jsonb_build_object('decision','quota_exceeded','used',5); end if;
  if (select count(*) from stepwise_usage.anonymous_events where network_day=d and network_digest=p_network_digest)>=15
    or (select count(*) from stepwise_usage.anonymous_events where network_day=d and network_digest=p_network_digest and created_at>ts-interval '1 minute')>=5 then
   return jsonb_build_object('decision','network_limited');
  end if;
  if b.spent_microusd::numeric+b.reserved_microusd::numeric+p_estimate>b.limit_microusd
   or a.spent_microusd::numeric+a.reserved_microusd::numeric+p_estimate>a.limit_microusd then return jsonb_build_object('decision','budget_exceeded'); end if;
  update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd+p_estimate where month_start=m;
  update stepwise_usage.anonymous_budget_windows set reserved_microusd=reserved_microusd+p_estimate where month_start=m;
  insert into stepwise_usage.anonymous_events(request_id,session_id,network_digest,network_day,event_type,fingerprint,budget_month,estimated_microusd,created_at)
   values(p_request_id,p_session_id,p_network_digest,d,p_event_type,p_fingerprint,m,p_estimate,ts);
  return jsonb_build_object('decision','reserved','used',used_count+1);
 end if;
 if p_action='uncertain' then
  if e.status='uncertain' then return jsonb_build_object('decision','replay'); end if;
  if e.status<>'processing' then return jsonb_build_object('decision','invalid_state'); end if;
  update stepwise_usage.anonymous_events set status='uncertain' where request_id=p_request_id;
  return jsonb_build_object('decision','uncertain');
 end if;
 if p_action='claim' then
  if e.status<>'reserved' then return jsonb_build_object('decision','replay'); end if;
  if p_provider is null or length(p_provider) not between 1 and 64 or p_model is null or length(p_model) not between 1 and 128 then raise exception 'invalid provider identity' using errcode='22023'; end if;
 elsif p_action='complete' then
  if p_actual is null or p_actual<0 or p_input_tokens is null or p_input_tokens<0 or p_output_tokens is null or p_output_tokens<0 then raise exception 'invalid settlement' using errcode='22023'; end if;
  if e.status='completed' then return jsonb_build_object('decision',case when e.actual_microusd=p_actual and e.input_tokens=p_input_tokens and e.output_tokens=p_output_tokens then 'replay' else 'conflict' end); end if;
  if e.status not in ('processing','uncertain') then return jsonb_build_object('decision','invalid_state'); end if;
 elsif p_action='release' then
  if e.status='released' then return jsonb_build_object('decision','replay'); end if;
  if e.status<>'reserved' then return jsonb_build_object('decision','invalid_state'); end if;
 end if;
 select * into strict b from stepwise_usage.budget_windows where month_start=e.budget_month for update;
 select * into strict a from stepwise_usage.anonymous_budget_windows where month_start=e.budget_month for update;
 if p_action='claim' then
  if b.spent_microusd::numeric+b.reserved_microusd::numeric>b.limit_microusd or a.spent_microusd::numeric+a.reserved_microusd::numeric>a.limit_microusd then return jsonb_build_object('decision','budget_exceeded'); end if;
  ts:=clock_timestamp();
  if e.network_day<>(ts at time zone 'UTC')::date then return jsonb_build_object('decision','expired'); end if;
  update stepwise_usage.anonymous_events set status='processing',started_at=greatest(ts,e.created_at),provider=p_provider,model=p_model where request_id=p_request_id;
  return jsonb_build_object('decision','claimed');
 end if;
 if b.reserved_microusd<e.estimated_microusd or a.reserved_microusd<e.estimated_microusd then raise exception 'anonymous reservation invariant violated' using errcode='23514'; end if;
 update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd-e.estimated_microusd,spent_microusd=spent_microusd+case when p_action='complete' then p_actual else 0 end where month_start=e.budget_month;
 update stepwise_usage.anonymous_budget_windows set reserved_microusd=reserved_microusd-e.estimated_microusd,spent_microusd=spent_microusd+case when p_action='complete' then p_actual else 0 end where month_start=e.budget_month;
 update stepwise_usage.anonymous_events set status=case when p_action='complete' then 'completed' else 'released' end,settled_at=greatest(clock_timestamp(),coalesce(e.started_at,e.created_at)),actual_microusd=case when p_action='complete' then p_actual else 0 end,input_tokens=case when p_action='complete' then p_input_tokens end,output_tokens=case when p_action='complete' then p_output_tokens end where request_id=p_request_id;
 select count(*) into used_count from stepwise_usage.anonymous_events where session_id=p_session_id and status<>'released';
 return jsonb_build_object('decision',case when p_action='complete' then 'completed' else 'released' end,'used',used_count);
end $$;
create function public.stepwise_transition_anonymous_usage(
 p_action text,p_session_id uuid,p_request_id uuid,p_event_type text,p_fingerprint bytea,
 p_network_digest bytea,p_network_day date,p_estimate bigint default null,p_actual bigint default null,
 p_input_tokens bigint default null,p_output_tokens bigint default null,p_provider text default null,p_model text default null
) returns jsonb language sql security invoker set search_path='' as $$
 select stepwise_usage.transition_anonymous_usage(p_action,p_session_id,p_request_id,p_event_type,p_fingerprint,p_network_digest,p_network_day,p_estimate,p_actual,p_input_tokens,p_output_tokens,p_provider,p_model);
$$;
revoke all on function stepwise_usage.transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
revoke all on function public.stepwise_transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function stepwise_usage.transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text) to service_role;
grant execute on function public.stepwise_transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text) to service_role;

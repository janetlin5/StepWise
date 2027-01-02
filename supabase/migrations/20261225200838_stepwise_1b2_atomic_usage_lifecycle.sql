-- Phase 1B.2a — transactional usage lifecycle; no budget is provisioned.
-- Only the trusted server may invoke the public invoker wrapper. The privileged
-- implementation lives in the non-exposed schema; all object names are qualified.
-- An idempotency UUID cannot be reused under a different billable feature.
alter table stepwise_usage.usage_events
  add constraint usage_events_user_request_unique unique(user_id,request_id);

create function stepwise_usage.transition_usage(
  p_action text, p_user_id uuid, p_request_id uuid, p_event_type text,
  p_fingerprint bytea, p_estimate bigint default null, p_actual bigint default null,
  p_input_tokens bigint default null, p_output_tokens bigint default null,
  p_provider text default null, p_model text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare
  e stepwise_usage.usage_events%rowtype;
  b stepwise_usage.budget_windows%rowtype;
  c stepwise_usage.usage_counters%rowtype;
  entitlement stepwise_usage.entitlements%rowtype;
  chosen_plan text;
  ts timestamptz;
  d date;
  m date;
begin
  if p_action is null or p_action not in ('reserve','claim','complete','release','uncertain')
    or p_user_id is null or p_request_id is null
    or p_event_type is null or p_event_type not in ('ai_message','upload_analysis','practice_generation')
    or p_fingerprint is null or octet_length(p_fingerprint) <> 32 then
    raise exception 'invalid usage request' using errcode='22023';
  end if;
  -- Serialize the same logical request even across feature and UTC window changes.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':' || p_request_id::text,0));
  -- Prevent account deletion from racing an admission or settlement.
  perform 1 from auth.users where id=p_user_id for key share;
  if not found then return jsonb_build_object('decision','unknown_user'); end if;
  select * into e from stepwise_usage.usage_events where user_id=p_user_id and request_id=p_request_id for update;
  if found then
    if e.event_type <> p_event_type or e.request_fingerprint <> p_fingerprint then
      return jsonb_build_object('decision','conflict');
    end if;
    if p_action='reserve' then
      if e.estimated_microusd is distinct from p_estimate then
        return jsonb_build_object('decision','conflict');
      end if;
      return jsonb_build_object('decision','replay','status',e.status);
    end if;
  elsif p_action <> 'reserve' then
    return jsonb_build_object('decision','not_found');
  end if;

  if p_action='reserve' then
    if p_estimate is null or p_estimate <= 0 or p_estimate > 1000000000000 then
      raise exception 'invalid estimate' using errcode='22023';
    end if;
    ts := clock_timestamp();
    d := (ts at time zone 'UTC')::date;
    m := date_trunc('month', ts at time zone 'UTC')::date;
    select case when plan='pro' and subscription_status='active' then 'pro' else 'free' end
      into chosen_plan from public.profiles where id=p_user_id;
    chosen_plan := coalesce(chosen_plan,'free');
    select * into entitlement from stepwise_usage.entitlements
      where policy_version=1 and plan=chosen_plan and event_type=p_event_type;
    if not found then return jsonb_build_object('decision','policy_unavailable'); end if;
    -- All budget-changing transitions lock budget before counter. No locks span
    -- provider/network calls. Use numeric for overflow-safe admission arithmetic.
    select * into b from stepwise_usage.budget_windows where month_start=m for update;
    if not found then return jsonb_build_object('decision','budget_unavailable'); end if;
    if b.spent_microusd::numeric+b.reserved_microusd::numeric+p_estimate > b.limit_microusd then
      return jsonb_build_object('decision','budget_exceeded');
    end if;
    if entitlement.window_kind='month' then d := m; end if;
    insert into stepwise_usage.usage_counters(user_id,event_type,window_kind,window_start)
      values(p_user_id,p_event_type,entitlement.window_kind,d) on conflict do nothing;
    select * into strict c from stepwise_usage.usage_counters
      where user_id=p_user_id and event_type=p_event_type and window_kind=entitlement.window_kind and window_start=d for update;
    if entitlement.request_limit is not null
      and c.reserved_count::numeric+c.consumed_count::numeric >= entitlement.request_limit then
      return jsonb_build_object('decision','quota_exceeded');
    end if;
    update stepwise_usage.budget_windows set reserved_microusd=reserved_microusd+p_estimate where month_start=m;
    update stepwise_usage.usage_counters set reserved_count=reserved_count+1
      where user_id=p_user_id and event_type=p_event_type and window_kind=entitlement.window_kind and window_start=d;
    insert into stepwise_usage.usage_events(user_id,event_type,request_id,request_fingerprint,policy_version,plan,window_kind,window_start,budget_month,estimated_microusd,created_at)
      values(p_user_id,p_event_type,p_request_id,p_fingerprint,entitlement.policy_version,chosen_plan,entitlement.window_kind,d,m,p_estimate,ts);
    return jsonb_build_object('decision','reserved','status','reserved');
  end if;

  if p_action='claim' then
    if e.status <> 'reserved' then return jsonb_build_object('decision','replay','status',e.status); end if;
    if p_provider is null or length(p_provider) not between 1 and 64 or p_model is null or length(p_model) not between 1 and 128 then
      raise exception 'invalid provider identity' using errcode='22023';
    end if;
    -- A reservation belongs to its original accounting window. A stale reservation
    -- must be released, not used to obtain a later month's provider call.
    ts := clock_timestamp();
    if e.budget_month <> date_trunc('month',ts at time zone 'UTC')::date
      or (e.window_kind='day' and e.window_start <> (ts at time zone 'UTC')::date) then
      return jsonb_build_object('decision','expired','status',e.status);
    end if;
    update stepwise_usage.usage_events set status='processing',started_at=greatest(ts,e.created_at),provider=p_provider,model=p_model where id=e.id;
    return jsonb_build_object('decision','claimed','status','processing');
  end if;

  if p_action='uncertain' then
    if e.status='uncertain' then return jsonb_build_object('decision','replay','status',e.status); end if;
    if e.status <> 'processing' then return jsonb_build_object('decision','invalid_state','status',e.status); end if;
    update stepwise_usage.usage_events set status='uncertain' where id=e.id;
    return jsonb_build_object('decision','uncertain','status','uncertain');
  end if;
  if p_action='complete' then
    if p_actual is null or p_actual < 0 or p_input_tokens is null or p_input_tokens < 0 or p_output_tokens is null or p_output_tokens < 0 then
      raise exception 'invalid settlement' using errcode='22023';
    end if;
    if e.status='completed' then
      return jsonb_build_object('decision',case when e.actual_microusd=p_actual and e.input_tokens=p_input_tokens and e.output_tokens=p_output_tokens then 'replay' else 'conflict' end,'status',e.status);
    end if;
    if e.status not in ('processing','uncertain') then return jsonb_build_object('decision','invalid_state','status',e.status); end if;
  elsif p_action='release' then
    if e.status='released' then return jsonb_build_object('decision','replay','status',e.status); end if;
    -- A claimed request may have incurred cost even if no response arrived.
    if e.status <> 'reserved' then return jsonb_build_object('decision','invalid_state','status',e.status); end if;
  end if;

  select * into strict b from stepwise_usage.budget_windows where month_start=e.budget_month for update;
  select * into strict c from stepwise_usage.usage_counters
    where user_id=e.user_id and event_type=e.event_type and window_kind=e.window_kind and window_start=e.window_start for update;
  if c.reserved_count < 1 or b.reserved_microusd < e.estimated_microusd then
    raise exception 'usage reservation invariant violated' using errcode='23514';
  end if;
  update stepwise_usage.budget_windows
    set reserved_microusd=reserved_microusd-e.estimated_microusd,
        spent_microusd=spent_microusd+case when p_action='complete' then p_actual else 0 end
    where month_start=e.budget_month;
  update stepwise_usage.usage_counters
    set reserved_count=reserved_count-1, consumed_count=consumed_count+case when p_action='complete' then 1 else 0 end
    where user_id=e.user_id and event_type=e.event_type and window_kind=e.window_kind and window_start=e.window_start;
  update stepwise_usage.usage_events
    set status=case when p_action='complete' then 'completed' else 'released' end,
        settled_at=greatest(clock_timestamp(),coalesce(e.started_at,e.created_at)),
        actual_microusd=case when p_action='complete' then p_actual else 0 end,
        input_tokens=case when p_action='complete' then p_input_tokens else null end,
        output_tokens=case when p_action='complete' then p_output_tokens else null end
    where id=e.id;
  return jsonb_build_object('decision',case when p_action='complete' then 'completed' else 'released' end);
end
$fn$;
revoke all on function stepwise_usage.transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function stepwise_usage.transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text) to service_role;

create function public.stepwise_transition_usage(
  p_action text, p_user_id uuid, p_request_id uuid, p_event_type text,
  p_fingerprint bytea, p_estimate bigint default null, p_actual bigint default null,
  p_input_tokens bigint default null, p_output_tokens bigint default null,
  p_provider text default null, p_model text default null
) returns jsonb language sql security invoker set search_path=''
as $fn$
  select stepwise_usage.transition_usage(p_action,p_user_id,p_request_id,p_event_type,p_fingerprint,p_estimate,p_actual,p_input_tokens,p_output_tokens,p_provider,p_model)
$fn$;
revoke all on function public.stepwise_transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.stepwise_transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text) to service_role;

-- Outstanding reservations cannot disappear during an account cascade.
-- Reconcile first; completed/released events are still removable through account deletion.
create function stepwise_usage.prevent_unsettled_deletion() returns trigger
language plpgsql security invoker set search_path=''
as $fn$
begin
  if old.status in ('reserved','processing','uncertain') then
    raise exception 'reconcile outstanding usage before deletion' using errcode='23514';
  end if;
  return old;
end
$fn$;
revoke all on function stepwise_usage.prevent_unsettled_deletion() from public,anon,authenticated,service_role;
create trigger usage_events_prevent_unsettled_deletion before delete on stepwise_usage.usage_events
for each row execute function stepwise_usage.prevent_unsettled_deletion();

-- Phase 1B.4B: durable dispatch receipts and conservative recovery.
create table stepwise_usage.ai_call_receipts (
 id uuid primary key default gen_random_uuid(),
 registered_event_id uuid references stepwise_usage.usage_events(id) on delete cascade,
 anonymous_request_id uuid references stepwise_usage.anonymous_events(request_id) on delete cascade,
 ordinal integer not null check (ordinal between 1 and 5),
 provider text not null check (provider='openai'),
 requested_model text not null check (length(requested_model) between 1 and 128),
 policy_version text not null check (policy_version ~ '^[a-zA-Z0-9._-]{1,64}$'),
 policy_sha256 bytea not null check (octet_length(policy_sha256)=32),
 ceiling_microusd bigint not null check (ceiling_microusd between 1 and 1000000000000),
 authorized_at timestamptz not null,
 actual_microusd bigint check (actual_microusd>=0),
 input_tokens bigint check (input_tokens>=0),
 cached_tokens bigint check (cached_tokens>=0 and cached_tokens<=input_tokens),
 output_tokens bigint check (output_tokens>=0),
 response_model text check (length(response_model) between 1 and 128),
 provider_response_id text check (provider_response_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
 recorded_at timestamptz,
 source text check (source in ('provider','operator')),
 evidence_ref text check (evidence_ref ~ '^[A-Za-z0-9._:/-]{1,128}$'),
 check ((registered_event_id is null)<>(anonymous_request_id is null)),
 check ((recorded_at is null and actual_microusd is null and input_tokens is null and cached_tokens is null and output_tokens is null and source is null and response_model is null and provider_response_id is null and evidence_ref is null)
 or (recorded_at is not null and recorded_at>=authorized_at and actual_microusd is not null and input_tokens is not null and cached_tokens is not null and output_tokens is not null and source is not null and response_model is not null
     and ((source='provider' and evidence_ref is null) or (source='operator' and evidence_ref is not null)))),
 unique(registered_event_id,ordinal), unique(anonymous_request_id,ordinal), unique(provider,provider_response_id)
);
alter table stepwise_usage.ai_call_receipts enable row level security;
revoke all on stepwise_usage.ai_call_receipts from public,anon,authenticated,service_role;
alter table stepwise_usage.usage_events add column recovery_action text check (recovery_action in ('expired_release','receipt_settlement'));
alter table stepwise_usage.anonymous_events add column recovery_action text check (recovery_action in ('expired_release','receipt_settlement'));

create or replace function stepwise_usage.authorize_ai_dispatch(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,
 p_ordinal integer,p_estimate bigint,p_provider text,p_model text,p_policy_version text,p_policy_sha256 bytea
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 g stepwise_usage.ai_dispatch_control%rowtype;
 u stepwise_usage.usage_events%rowtype;
 a stepwise_usage.anonymous_events%rowtype;
 b stepwise_usage.budget_windows%rowtype;
 ab stepwise_usage.anonymous_budget_windows%rowtype;
 m date; d date; ts timestamptz; n integer; ceiling bigint; reserved bigint; st text; outcome jsonb;
begin
 if p_action is distinct from 'dispatch' or p_actor_id is null or p_request_id is null or p_guest is null
 or p_event_type is null or p_event_type not in ('ai_message','upload_analysis','practice_generation')
 or p_fingerprint is null or octet_length(p_fingerprint)<>32
 or p_ordinal is null or p_ordinal not between 1 and 5
 or p_estimate is null or p_estimate not between 1 and 1000000000000
 or p_provider is distinct from 'openai' or p_model is null or length(p_model) not between 1 and 128
 or p_policy_version is null or p_policy_version !~ '^[a-zA-Z0-9._-]{1,64}$'
 or p_policy_sha256 is null or octet_length(p_policy_sha256)<>32 then
  raise exception 'invalid dispatch request' using errcode='22023';
 end if;
 -- Shared gate lock serializes dispatch admission against an operator disabling it.
 -- Never hold locks across external calls. A previously authorized call may still run.
 select * into g from stepwise_usage.ai_dispatch_control where singleton for share;
 if not found or not g.enabled or (p_guest and not g.guest_enabled) then
  return jsonb_build_object('decision','disabled');
 end if;
 if g.policy_version is distinct from p_policy_version or g.policy_sha256 is distinct from p_policy_sha256 then
  return jsonb_build_object('decision','policy_unavailable');
 end if;
 -- Preserve the existing lifecycle lock order: identity/request, event, global budget, guest budget.
 if p_guest then
  perform pg_catalog.pg_advisory_xact_lock(701,pg_catalog.hashtext(p_request_id::text));
  perform pg_catalog.pg_advisory_xact_lock(702,pg_catalog.hashtext(p_actor_id::text));
  select * into a from stepwise_usage.anonymous_events where request_id=p_request_id for update;
  if not found or a.session_id<>p_actor_id or a.event_type<>p_event_type or a.fingerprint<>p_fingerprint then
   return jsonb_build_object('decision','conflict');
  end if;
  m:=a.budget_month; d:=a.network_day; n:=a.dispatch_count; ceiling:=a.dispatch_ceiling_microusd; reserved:=a.estimated_microusd; st:=a.status;
 else
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text || ':' || p_request_id::text,0));
  perform 1 from auth.users where id=p_actor_id for key share;
  if not found then return jsonb_build_object('decision','conflict'); end if;
  select * into u from stepwise_usage.usage_events where user_id=p_actor_id and request_id=p_request_id for update;
  if not found or u.event_type<>p_event_type or u.request_fingerprint<>p_fingerprint then
   return jsonb_build_object('decision','conflict');
  end if;
  m:=u.budget_month; d:=case when u.window_kind='day' then u.window_start end; n:=u.dispatch_count; ceiling:=u.dispatch_ceiling_microusd; reserved:=u.estimated_microusd; st:=u.status;
 end if;
 if p_ordinal<=n then return jsonb_build_object('decision','replay'); end if;
 if p_ordinal<>n+1 or (n=0 and st<>'reserved') or (n>0 and st<>'processing') then
  return jsonb_build_object('decision','invalid_state');
 end if;
 if ceiling::numeric+p_estimate>reserved then return jsonb_build_object('decision','limit_exceeded'); end if;
 select * into b from stepwise_usage.budget_windows where month_start=m for update;
 if not found or b.spent_microusd::numeric+b.reserved_microusd::numeric>b.limit_microusd then return jsonb_build_object('decision','budget_exceeded'); end if;
 if p_guest then
  select * into ab from stepwise_usage.anonymous_budget_windows where month_start=m for update;
  if not found or ab.spent_microusd::numeric+ab.reserved_microusd::numeric>ab.limit_microusd then return jsonb_build_object('decision','budget_exceeded'); end if;
 end if;
 ts:=clock_timestamp();
 if m<>date_trunc('month',ts at time zone 'UTC')::date or (d is not null and d<>(ts at time zone 'UTC')::date) then return jsonb_build_object('decision','expired'); end if;
 if n=0 then
  if p_guest then
   outcome:=stepwise_usage.transition_anonymous_usage('claim',p_actor_id,p_request_id,p_event_type,p_fingerprint,a.network_digest,a.network_day,p_provider=>p_provider,p_model=>p_model);
  else
   outcome:=stepwise_usage.transition_usage('claim',p_actor_id,p_request_id,p_event_type,p_fingerprint,p_provider=>p_provider,p_model=>p_model);
  end if;
  if outcome->>'decision' is distinct from 'claimed' then return outcome; end if;
 end if;
 if p_guest then
  update stepwise_usage.anonymous_events set dispatch_count=n+1,dispatch_ceiling_microusd=ceiling+p_estimate where request_id=p_request_id;
 else
  update stepwise_usage.usage_events set dispatch_count=n+1,dispatch_ceiling_microusd=ceiling+p_estimate where id=u.id;
 end if;
 insert into stepwise_usage.ai_call_receipts(registered_event_id,anonymous_request_id,ordinal,provider,requested_model,policy_version,policy_sha256,ceiling_microusd,authorized_at)
 values(case when not p_guest then u.id end,case when p_guest then a.request_id end,p_ordinal,p_provider,p_model,p_policy_version,p_policy_sha256,p_estimate,clock_timestamp());
 return jsonb_build_object('decision','authorized');
end $$;

-- Internal owner function; only the trusted service wrapper below can record live provider usage.
create function stepwise_usage.write_ai_receipt(
 p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,p_ordinal integer,
 p_actual bigint,p_input_tokens bigint,p_cached_tokens bigint,p_output_tokens bigint,p_response_model text,p_provider_response_id text,
 p_source text,p_evidence_ref text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u stepwise_usage.usage_events%rowtype; a stepwise_usage.anonymous_events%rowtype; r stepwise_usage.ai_call_receipts%rowtype; st text;
begin
 if p_actor_id is null or p_request_id is null or p_guest is null or p_event_type is null or p_fingerprint is null or octet_length(p_fingerprint)<>32
 or p_ordinal is null or p_ordinal not between 1 and 5 or p_actual is null or p_actual<0 or p_input_tokens is null or p_input_tokens<0
 or p_cached_tokens is null or p_cached_tokens<0 or p_cached_tokens>p_input_tokens or p_output_tokens is null or p_output_tokens<0
 or p_response_model is null or length(p_response_model) not between 1 and 128
 or (p_provider_response_id is not null and p_provider_response_id !~ '^[A-Za-z0-9._:-]{1,128}$')
 or p_source is null or p_source not in ('provider','operator')
 or (p_source='provider' and p_evidence_ref is not null)
 or (p_source='operator' and (p_evidence_ref is null or p_evidence_ref !~ '^[A-Za-z0-9._:/-]{1,128}$')) then
  raise exception 'invalid receipt' using errcode='22023';
 end if;
 -- The parent row serializes receipts, settlement and recovery. No budget/advisory locks acquired after it.
 if p_guest then
  select * into a from stepwise_usage.anonymous_events where request_id=p_request_id for update;
  if not found or a.session_id<>p_actor_id or a.event_type<>p_event_type or a.fingerprint<>p_fingerprint then return jsonb_build_object('decision','conflict'); end if;
  st:=a.status;
  select * into r from stepwise_usage.ai_call_receipts where anonymous_request_id=a.request_id and ordinal=p_ordinal for update;
 else
  select * into u from stepwise_usage.usage_events where user_id=p_actor_id and request_id=p_request_id for update;
  if not found or u.event_type<>p_event_type or u.request_fingerprint<>p_fingerprint then return jsonb_build_object('decision','conflict'); end if;
  st:=u.status;
  select * into r from stepwise_usage.ai_call_receipts where registered_event_id=u.id and ordinal=p_ordinal for update;
 end if;
 if not found then return jsonb_build_object('decision','missing_dispatch'); end if;
 if r.recorded_at is not null then
  if r.actual_microusd=p_actual and r.input_tokens=p_input_tokens and r.cached_tokens=p_cached_tokens and r.output_tokens=p_output_tokens
   and r.response_model=p_response_model and r.provider_response_id is not distinct from p_provider_response_id
   and r.source=p_source and r.evidence_ref is not distinct from p_evidence_ref then return jsonb_build_object('decision','replay'); end if;
  return jsonb_build_object('decision','conflict');
 end if;
 if st not in ('processing','uncertain') then return jsonb_build_object('decision','invalid_state'); end if;
 if p_source='operator' and r.authorized_at>clock_timestamp()-interval '15 minutes' then return jsonb_build_object('decision','not_stale'); end if;
 update stepwise_usage.ai_call_receipts set actual_microusd=p_actual,input_tokens=p_input_tokens,cached_tokens=p_cached_tokens,output_tokens=p_output_tokens,
 response_model=p_response_model,provider_response_id=p_provider_response_id,recorded_at=clock_timestamp(),source=p_source,evidence_ref=p_evidence_ref where id=r.id;
 return jsonb_build_object('decision','recorded');
end $$;
revoke all on function stepwise_usage.write_ai_receipt(uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text,text,text) from public,anon,authenticated,service_role;
create function stepwise_usage.record_ai_call(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,p_ordinal integer,
 p_actual bigint,p_input_tokens bigint,p_cached_tokens bigint,p_output_tokens bigint,p_response_model text,p_provider_response_id text
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_action is distinct from 'record' then raise exception 'invalid receipt action' using errcode='22023'; end if;
 return stepwise_usage.write_ai_receipt(p_actor_id,p_request_id,p_guest,p_event_type,p_fingerprint,p_ordinal,p_actual,p_input_tokens,p_cached_tokens,p_output_tokens,p_response_model,p_provider_response_id,'provider',null);
end $$;
create function public.stepwise_record_ai_call(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,p_ordinal integer,
 p_actual bigint,p_input_tokens bigint,p_cached_tokens bigint,p_output_tokens bigint,p_response_model text,p_provider_response_id text
) returns jsonb language sql security invoker set search_path='' as $$
 select stepwise_usage.record_ai_call(p_action,p_actor_id,p_request_id,p_guest,p_event_type,p_fingerprint,p_ordinal,p_actual,p_input_tokens,p_cached_tokens,p_output_tokens,p_response_model,p_provider_response_id);
$$;
revoke all on function stepwise_usage.record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
revoke all on function public.stepwise_record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function stepwise_usage.record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text) to service_role;
grant execute on function public.stepwise_record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text) to service_role;

-- Every new-style completed request must match the durable ledger exactly.
-- Existing legacy records (dispatch_count=0) are not reconstructed or silently changed.
create function stepwise_usage.guard_receipt_settlement() returns trigger language plpgsql security definer set search_path='' as $$
declare n bigint; measured bigint; cost numeric; inputs numeric; outputs numeric;
begin
 if new.status='completed' and old.status is distinct from 'completed' and old.dispatch_count>0 then
  if tg_table_name='usage_events' then
   select count(*),count(recorded_at),sum(actual_microusd),sum(input_tokens),sum(output_tokens) into n,measured,cost,inputs,outputs from stepwise_usage.ai_call_receipts where registered_event_id=old.id;
  else
   select count(*),count(recorded_at),sum(actual_microusd),sum(input_tokens),sum(output_tokens) into n,measured,cost,inputs,outputs from stepwise_usage.ai_call_receipts where anonymous_request_id=old.request_id;
  end if;
  if n<>old.dispatch_count or measured<>n or cost is distinct from new.actual_microusd::numeric or inputs is distinct from new.input_tokens::numeric or outputs is distinct from new.output_tokens::numeric then
   raise exception 'AI receipt settlement mismatch' using errcode='23514';
  end if;
 end if;
 return new;
end $$;
revoke all on function stepwise_usage.guard_receipt_settlement() from public,anon,authenticated,service_role;
create trigger usage_receipt_settlement before update of status on stepwise_usage.usage_events for each row execute function stepwise_usage.guard_receipt_settlement();
create trigger guest_receipt_settlement before update of status on stepwise_usage.anonymous_events for each row execute function stepwise_usage.guard_receipt_settlement();

-- Owner-only recovery; no browser/service role access. Lock order mirrors lifecycle.
-- Stale reserved request may be released; a claimed request is settled only with ALL receipts recorded.
create function stepwise_usage.recover_ai_request(p_actor_id uuid,p_request_id uuid,p_guest boolean)
 returns jsonb language plpgsql security invoker set search_path='' as $$
declare u stepwise_usage.usage_events%rowtype; a stepwise_usage.anonymous_events%rowtype;
 st text; ts timestamptz; n integer; total bigint; measured bigint; latest timestamptz; cost numeric; inputs numeric; outputs numeric; outcome jsonb; action text;
begin
 if p_actor_id is null or p_request_id is null or p_guest is null then raise exception 'invalid recovery request' using errcode='22023'; end if;
 if p_guest then
  perform pg_catalog.pg_advisory_xact_lock(701,pg_catalog.hashtext(p_request_id::text));
  perform pg_catalog.pg_advisory_xact_lock(702,pg_catalog.hashtext(p_actor_id::text));
  select * into a from stepwise_usage.anonymous_events where request_id=p_request_id and session_id=p_actor_id for update;
  if not found then return jsonb_build_object('decision','not_found'); end if;
  st:=a.status;ts:=coalesce(a.started_at,a.created_at);n:=a.dispatch_count;
  select count(*),count(recorded_at),max(greatest(authorized_at,coalesce(recorded_at,authorized_at))),sum(actual_microusd),sum(input_tokens),sum(output_tokens) into total,measured,latest,cost,inputs,outputs from stepwise_usage.ai_call_receipts where anonymous_request_id=a.request_id;
 else
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text || ':' || p_request_id::text,0));
  perform 1 from auth.users where id=p_actor_id for key share;
  if not found then return jsonb_build_object('decision','not_found'); end if;
  select * into u from stepwise_usage.usage_events where user_id=p_actor_id and request_id=p_request_id for update;
  if not found then return jsonb_build_object('decision','not_found'); end if;
  st:=u.status;ts:=coalesce(u.started_at,u.created_at);n:=u.dispatch_count;
  select count(*),count(recorded_at),max(greatest(authorized_at,coalesce(recorded_at,authorized_at))),sum(actual_microusd),sum(input_tokens),sum(output_tokens) into total,measured,latest,cost,inputs,outputs from stepwise_usage.ai_call_receipts where registered_event_id=u.id;
 end if;
 if st in ('completed','released') then return jsonb_build_object('decision','replay','status',st); end if;
 if greatest(ts,coalesce(latest,ts))>clock_timestamp()-interval '15 minutes' then return jsonb_build_object('decision','not_stale'); end if;
 if st='reserved' and n=0 and total=0 then action:='expired_release';
 elsif st in ('processing','uncertain') and n>0 and total=n and measured=n then action:='receipt_settlement';
 else return jsonb_build_object('decision','evidence_required'); end if;
 if p_guest then
  if action='expired_release' then outcome:=stepwise_usage.transition_anonymous_usage('release',p_actor_id,p_request_id,a.event_type,a.fingerprint,a.network_digest,a.network_day);
  else outcome:=stepwise_usage.transition_anonymous_usage('complete',p_actor_id,p_request_id,a.event_type,a.fingerprint,a.network_digest,a.network_day,p_actual=>cost::bigint,p_input_tokens=>inputs::bigint,p_output_tokens=>outputs::bigint); end if;
  if outcome->>'decision' in ('released','completed') then update stepwise_usage.anonymous_events set recovery_action=action where request_id=a.request_id; end if;
 else
  if action='expired_release' then outcome:=stepwise_usage.transition_usage('release',p_actor_id,p_request_id,u.event_type,u.request_fingerprint);
  else outcome:=stepwise_usage.transition_usage('complete',p_actor_id,p_request_id,u.event_type,u.request_fingerprint,p_actual=>cost::bigint,p_input_tokens=>inputs::bigint,p_output_tokens=>outputs::bigint); end if;
  if outcome->>'decision' in ('released','completed') then update stepwise_usage.usage_events set recovery_action=action where id=u.id; end if;
 end if;
 return outcome;
end $$;
revoke all on function stepwise_usage.recover_ai_request(uuid,uuid,boolean) from public,anon,authenticated,service_role;

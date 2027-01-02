-- Phase 1B.4B.1: immutable pricing, fenced dispatch, independent receipt validation.
create table stepwise_usage.ai_pricing_policies (
 policy_sha256 bytea primary key check (octet_length(policy_sha256)=32),
 policy_version text unique not null check (policy_version ~ '^[a-zA-Z0-9._-]{1,64}$'),
 raw_policy text not null check (octet_length(raw_policy) between 1 and 1000000),
 registered_at timestamptz not null default clock_timestamp(),
 check (policy_sha256=pg_catalog.sha256(pg_catalog.convert_to(raw_policy,'UTF8'))),
 check ((raw_policy::jsonb->>'version') is not distinct from policy_version)
);
alter table stepwise_usage.ai_pricing_policies enable row level security;
revoke all on stepwise_usage.ai_pricing_policies from public,anon,authenticated,service_role;
create function stepwise_usage.immutable_pricing() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'pricing history is immutable' using errcode='23514'; end $$;
revoke all on function stepwise_usage.immutable_pricing() from public,anon,authenticated,service_role;
create trigger immutable_pricing before update or delete on stepwise_usage.ai_pricing_policies for each row execute function stepwise_usage.immutable_pricing();
create function stepwise_usage.register_ai_pricing_policy(p_raw text) returns bytea language plpgsql set search_path='' as $$
declare p jsonb:=p_raw::jsonb; pair record; r jsonb; k text; n numeric; digest bytea;
begin
 if p_raw is null or octet_length(p_raw)>1000000 or jsonb_typeof(p->'models') is distinct from 'object' or p->'models'='{}'::jsonb then raise exception 'invalid pricing policy' using errcode='22023'; end if;
 for pair in select * from jsonb_each(p->'models') loop
  r:=pair.value;
  if length(pair.key) not between 1 and 128 or jsonb_typeof(r) is distinct from 'object' then raise exception 'invalid model' using errcode='22023'; end if;
  foreach k in array array['maxInputTokens','inputMicrousdPerMillion','cachedInputMicrousdPerMillion','outputMicrousdPerMillion'] loop
   if jsonb_typeof(r->k) is distinct from 'number' then raise exception 'invalid rate' using errcode='22023'; end if;
   n:=(r->>k)::numeric;
   if n<>trunc(n) or n<(case when k='cachedInputMicrousdPerMillion' then 0 else 1 end) or n>(case when k='maxInputTokens' then 10000000 else 1000000000000 end) then raise exception 'invalid rate' using errcode='22023'; end if;
  end loop;
  if (r->>'cachedInputMicrousdPerMillion')::numeric>(r->>'inputMicrousdPerMillion')::numeric or jsonb_typeof(r->'responseModels') is distinct from 'array' then raise exception 'invalid response policy' using errcode='22023'; end if;
  if jsonb_array_length(r->'responseModels')=0 or exists(select 1 from jsonb_array_elements(r->'responseModels') x where jsonb_typeof(x)<>'string' or length(x#>>'{}') not between 1 and 128) or (select count(distinct x) from jsonb_array_elements(r->'responseModels') x)<>jsonb_array_length(r->'responseModels') then raise exception 'invalid response models' using errcode='22023'; end if;
 end loop;
 digest:=pg_catalog.sha256(pg_catalog.convert_to(p_raw,'UTF8'));
 insert into stepwise_usage.ai_pricing_policies(policy_sha256,policy_version,raw_policy) values(digest,p->>'version',p_raw) on conflict(policy_sha256) do nothing;
 return digest;
end $$;
revoke all on function stepwise_usage.register_ai_pricing_policy(text) from public,anon,authenticated,service_role;
alter table stepwise_usage.usage_events add column execution_id uuid, add column lease_expires_at timestamptz,
 add constraint usage_execution_pair check ((execution_id is null)=(lease_expires_at is null));
alter table stepwise_usage.anonymous_events add column execution_id uuid, add column lease_expires_at timestamptz,
 add constraint anonymous_execution_pair check ((execution_id is null)=(lease_expires_at is null));
alter table stepwise_usage.ai_call_receipts add column execution_id uuid, add column output_limit integer check (output_limit between 1 and 10000),
 add column provider_request_id text check(provider_request_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
 add constraint receipt_execution_pair check ((execution_id is null)=(output_limit is null)),
 add constraint provider_request_measured check (provider_request_id is null or recorded_at is not null),
 add constraint unique_provider_request unique(provider,provider_request_id);
-- Receipt UUID is the durable X-Client-Request-Id; no retry or exactly-once provider guarantee.
create function stepwise_usage.policy_rate(p_hash bytea,p_version text,p_model text) returns jsonb language sql stable set search_path='' as $$
 select raw_policy::jsonb->'models'->p_model from stepwise_usage.ai_pricing_policies where policy_sha256=p_hash and policy_version=p_version
$$;
revoke all on function stepwise_usage.policy_rate(bytea,text,text) from public,anon,authenticated,service_role;
create function stepwise_usage.rate_cost(p_rate jsonb,p_input bigint,p_cached bigint,p_output bigint) returns numeric language sql immutable set search_path='' as $$
 select ceil(((p_input-p_cached)::numeric*(p_rate->>'inputMicrousdPerMillion')::numeric+p_cached::numeric*(p_rate->>'cachedInputMicrousdPerMillion')::numeric+p_output::numeric*(p_rate->>'outputMicrousdPerMillion')::numeric)/1000000)
$$;
revoke all on function stepwise_usage.rate_cost(jsonb,bigint,bigint,bigint) from public,anon,authenticated,service_role;
create function stepwise_usage.authorize_ai_dispatch_v2(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,
 p_ordinal integer,p_estimate bigint,p_provider text,p_model text,p_policy_version text,p_policy_sha256 bytea,p_execution_id uuid,p_output_limit integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 g stepwise_usage.ai_dispatch_control%rowtype;
 u stepwise_usage.usage_events%rowtype;
 a stepwise_usage.anonymous_events%rowtype;
 b stepwise_usage.budget_windows%rowtype;
 ab stepwise_usage.anonymous_budget_windows%rowtype;
 m date; d date; ts timestamptz; n integer; ceiling bigint; reserved bigint; st text; outcome jsonb; rate jsonb; receipt_id uuid; owner_id uuid; lease timestamptz;
begin
 if p_execution_id is null or p_output_limit is null or p_output_limit not between 1 and 10000 or p_action is distinct from 'dispatch' or p_actor_id is null or p_request_id is null or p_guest is null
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
 rate:=stepwise_usage.policy_rate(p_policy_sha256,p_policy_version,p_model);
 if rate is null or stepwise_usage.rate_cost(rate,(rate->>'maxInputTokens')::bigint,0,p_output_limit) is distinct from p_estimate::numeric then return jsonb_build_object('decision','policy_unavailable'); end if;
 -- Preserve the existing lifecycle lock order: identity/request, event, global budget, guest budget.
 if p_guest then
  perform pg_catalog.pg_advisory_xact_lock(701,pg_catalog.hashtext(p_request_id::text));
  perform pg_catalog.pg_advisory_xact_lock(702,pg_catalog.hashtext(p_actor_id::text));
  select * into a from stepwise_usage.anonymous_events where request_id=p_request_id for update;
  if not found or a.session_id<>p_actor_id or a.event_type<>p_event_type or a.fingerprint<>p_fingerprint then
   return jsonb_build_object('decision','conflict');
  end if;
  m:=a.budget_month; d:=a.network_day; n:=a.dispatch_count; ceiling:=a.dispatch_ceiling_microusd; reserved:=a.estimated_microusd; st:=a.status;owner_id:=a.execution_id;lease:=a.lease_expires_at;
 else
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text || ':' || p_request_id::text,0));
  perform 1 from auth.users where id=p_actor_id for key share;
  if not found then return jsonb_build_object('decision','conflict'); end if;
  select * into u from stepwise_usage.usage_events where user_id=p_actor_id and request_id=p_request_id for update;
  if not found or u.event_type<>p_event_type or u.request_fingerprint<>p_fingerprint then
   return jsonb_build_object('decision','conflict');
  end if;
  m:=u.budget_month; d:=case when u.window_kind='day' then u.window_start end; n:=u.dispatch_count; ceiling:=u.dispatch_ceiling_microusd; reserved:=u.estimated_microusd; st:=u.status;owner_id:=u.execution_id;lease:=u.lease_expires_at;
 end if;
 if n>0 and (owner_id is distinct from p_execution_id or lease is null or lease<=clock_timestamp()) then return jsonb_build_object('decision','invalid_state'); end if;
 if p_ordinal<=n then return jsonb_build_object('decision','replay'); end if;
 if n>0 and exists(select 1 from stepwise_usage.ai_call_receipts r where (case when p_guest then r.anonymous_request_id=a.request_id else r.registered_event_id=u.id end) and (r.recorded_at is null or r.policy_sha256<>p_policy_sha256 or r.actual_microusd>r.ceiling_microusd or r.output_tokens>r.output_limit or r.input_tokens>(stepwise_usage.policy_rate(r.policy_sha256,r.policy_version,r.requested_model)->>'maxInputTokens')::bigint)) then return jsonb_build_object('decision','invalid_state'); end if;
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
  update stepwise_usage.anonymous_events set dispatch_count=n+1,dispatch_ceiling_microusd=ceiling+p_estimate,execution_id=p_execution_id,lease_expires_at=coalesce(lease,clock_timestamp()+interval '10 minutes') where request_id=p_request_id;
 else
  update stepwise_usage.usage_events set dispatch_count=n+1,dispatch_ceiling_microusd=ceiling+p_estimate,execution_id=p_execution_id,lease_expires_at=coalesce(lease,clock_timestamp()+interval '10 minutes') where id=u.id;
 end if;
 insert into stepwise_usage.ai_call_receipts(registered_event_id,anonymous_request_id,ordinal,provider,requested_model,policy_version,policy_sha256,ceiling_microusd,authorized_at,execution_id,output_limit)
 values(case when not p_guest then u.id end,case when p_guest then a.request_id end,p_ordinal,p_provider,p_model,p_policy_version,p_policy_sha256,p_estimate,clock_timestamp(),p_execution_id,p_output_limit) returning id into receipt_id;
 return jsonb_build_object('decision','authorized','client_request_id',receipt_id);
end $$;

create function public.stepwise_authorize_ai_dispatch_v2(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,
 p_ordinal integer,p_estimate bigint,p_provider text,p_model text,p_policy_version text,p_policy_sha256 bytea,p_execution_id uuid,p_output_limit integer
) returns jsonb language sql security invoker set search_path='' as $$
 select stepwise_usage.authorize_ai_dispatch_v2(p_action,p_actor_id,p_request_id,p_guest,p_event_type,p_fingerprint,p_ordinal,p_estimate,p_provider,p_model,p_policy_version,p_policy_sha256,p_execution_id,p_output_limit)
$$;
revoke all on function public.stepwise_authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea),stepwise_usage.authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea),public.stepwise_record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text),stepwise_usage.record_ai_call(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
revoke all on function public.stepwise_authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer),stepwise_usage.authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.stepwise_authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer),stepwise_usage.authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer) to service_role;
-- Independently validate all newly fenced receipts, including operator evidence.
create function stepwise_usage.validate_fenced_receipt() returns trigger language plpgsql set search_path='' as $$
declare rate jsonb;
begin
 if new.execution_id is not null and new.recorded_at is not null then
  rate:=stepwise_usage.policy_rate(new.policy_sha256,new.policy_version,new.requested_model);
  if rate is null or not (rate->'responseModels' ? new.response_model) or stepwise_usage.rate_cost(rate,new.input_tokens,new.cached_tokens,new.output_tokens) is distinct from new.actual_microusd::numeric then raise exception 'receipt contradicts immutable pricing' using errcode='23514'; end if;
 end if;
 return new;
end $$;
revoke all on function stepwise_usage.validate_fenced_receipt() from public,anon,authenticated,service_role;
create trigger validate_fenced_receipt before insert or update on stepwise_usage.ai_call_receipts for each row execute function stepwise_usage.validate_fenced_receipt();
create function stepwise_usage.record_ai_call_v2(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,p_ordinal integer,
 p_actual bigint,p_input_tokens bigint,p_cached_tokens bigint,p_output_tokens bigint,p_response_model text,p_provider_response_id text,
 p_execution_id uuid,p_client_request_id uuid,p_provider_request_id text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare r stepwise_usage.ai_call_receipts%rowtype; parent_id uuid; result jsonb;
begin
 if p_action is distinct from 'record' or p_execution_id is null or p_client_request_id is null or p_guest is null or (p_provider_request_id is not null and p_provider_request_id !~ '^[A-Za-z0-9._:-]{1,128}$') then raise exception 'invalid fenced receipt' using errcode='22023'; end if;
 -- Same parent-first lock order as write_ai_receipt.
 if p_guest then
  select request_id into parent_id from stepwise_usage.anonymous_events where request_id=p_request_id and session_id=p_actor_id and execution_id=p_execution_id for update;
 else
  select id into parent_id from stepwise_usage.usage_events where request_id=p_request_id and user_id=p_actor_id and execution_id=p_execution_id for update;
 end if;
 if not found then return jsonb_build_object('decision','conflict'); end if;
 select * into r from stepwise_usage.ai_call_receipts where id=p_client_request_id and execution_id=p_execution_id and ordinal=p_ordinal and (case when p_guest then anonymous_request_id else registered_event_id end)=parent_id for update;
 if not found then return jsonb_build_object('decision','missing_dispatch'); end if;
 if r.recorded_at is not null and r.provider_request_id is distinct from p_provider_request_id then return jsonb_build_object('decision','conflict'); end if;
 result:=stepwise_usage.write_ai_receipt(p_actor_id,p_request_id,p_guest,p_event_type,p_fingerprint,p_ordinal,p_actual,p_input_tokens,p_cached_tokens,p_output_tokens,p_response_model,p_provider_response_id,'provider',null);
 if result->>'decision'='recorded' then update stepwise_usage.ai_call_receipts set provider_request_id=p_provider_request_id where id=r.id; end if;
 return result;
end $$;
create function public.stepwise_record_ai_call_v2(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,p_ordinal integer,
 p_actual bigint,p_input_tokens bigint,p_cached_tokens bigint,p_output_tokens bigint,p_response_model text,p_provider_response_id text,
 p_execution_id uuid,p_client_request_id uuid,p_provider_request_id text
) returns jsonb language sql security invoker set search_path='' as $$
 select stepwise_usage.record_ai_call_v2(p_action,p_actor_id,p_request_id,p_guest,p_event_type,p_fingerprint,p_ordinal,p_actual,p_input_tokens,p_cached_tokens,p_output_tokens,p_response_model,p_provider_response_id,p_execution_id,p_client_request_id,p_provider_request_id)
$$;
revoke all on function public.stepwise_record_ai_call_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text,uuid,uuid,text),stepwise_usage.record_ai_call_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.stepwise_record_ai_call_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text,uuid,uuid,text),stepwise_usage.record_ai_call_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,bigint,bigint,bigint,text,text,uuid,uuid,text) to service_role;

create function stepwise_usage.transition_usage_guard(
  p_action text, p_user_id uuid, p_request_id uuid, p_event_type text,
  p_fingerprint bytea, p_estimate bigint default null, p_actual bigint default null,
  p_input_tokens bigint default null, p_output_tokens bigint default null,
  p_provider text default null, p_model text default null
) returns jsonb language plpgsql security definer set search_path=''
as $fn$
begin
 if p_action='claim' then raise exception 'direct claim disabled' using errcode='22023'; end if;
 return stepwise_usage.transition_usage(p_action,p_user_id,p_request_id,p_event_type,p_fingerprint,p_estimate,p_actual,p_input_tokens,p_output_tokens,p_provider,p_model);
end;
$fn$;
create or replace function public.stepwise_transition_usage(
  p_action text, p_user_id uuid, p_request_id uuid, p_event_type text,
  p_fingerprint bytea, p_estimate bigint default null, p_actual bigint default null,
  p_input_tokens bigint default null, p_output_tokens bigint default null,
  p_provider text default null, p_model text default null
) returns jsonb language sql security invoker set search_path=''
as $fn$
  select stepwise_usage.transition_usage_guard(p_action,p_user_id,p_request_id,p_event_type,p_fingerprint,p_estimate,p_actual,p_input_tokens,p_output_tokens,p_provider,p_model)
$fn$;
revoke all on function stepwise_usage.transition_usage(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text),stepwise_usage.transition_usage_guard(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function stepwise_usage.transition_usage_guard(text,uuid,uuid,text,bytea,bigint,bigint,bigint,bigint,text,text) to service_role;

create function stepwise_usage.transition_anonymous_usage_guard(
 p_action text,p_session_id uuid,p_request_id uuid,p_event_type text,p_fingerprint bytea,
 p_network_digest bytea,p_network_day date,p_estimate bigint default null,p_actual bigint default null,
 p_input_tokens bigint default null,p_output_tokens bigint default null,p_provider text default null,p_model text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_action='claim' then raise exception 'direct claim disabled' using errcode='22023'; end if;
 return stepwise_usage.transition_anonymous_usage(p_action,p_session_id,p_request_id,p_event_type,p_fingerprint,p_network_digest,p_network_day,p_estimate,p_actual,p_input_tokens,p_output_tokens,p_provider,p_model);
end;
$$;
create or replace function public.stepwise_transition_anonymous_usage(
 p_action text,p_session_id uuid,p_request_id uuid,p_event_type text,p_fingerprint bytea,
 p_network_digest bytea,p_network_day date,p_estimate bigint default null,p_actual bigint default null,
 p_input_tokens bigint default null,p_output_tokens bigint default null,p_provider text default null,p_model text default null
) returns jsonb language sql security invoker set search_path='' as $$
 select stepwise_usage.transition_anonymous_usage_guard(p_action,p_session_id,p_request_id,p_event_type,p_fingerprint,p_network_digest,p_network_day,p_estimate,p_actual,p_input_tokens,p_output_tokens,p_provider,p_model);
$$;
revoke all on function stepwise_usage.transition_anonymous_usage(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text),stepwise_usage.transition_anonymous_usage_guard(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function stepwise_usage.transition_anonymous_usage_guard(text,uuid,uuid,text,bytea,bytea,date,bigint,bigint,bigint,bigint,text,text) to service_role;
create or replace function stepwise_usage.recover_ai_request(p_actor_id uuid,p_request_id uuid,p_guest boolean)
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
 if coalesce(case when p_guest then a.lease_expires_at else u.lease_expires_at end,'-infinity'::timestamptz)>clock_timestamp() then return jsonb_build_object('decision','active_execution'); end if;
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

-- Owner-only bounded recovery pump: no timer, external calls, or retry of unknown dispatches.
create index usage_recovery_candidates on stepwise_usage.usage_events(created_at) where status in ('reserved','processing','uncertain');
create index anonymous_recovery_candidates on stepwise_usage.anonymous_events(created_at) where status in ('reserved','processing','uncertain');
create function stepwise_usage.recover_next_ai_request() returns jsonb language plpgsql set search_path='' as $$
declare c record;
begin
 select * into c from (
  select u.user_id actor,u.request_id,false guest,u.created_at from stepwise_usage.usage_events u
  where u.status in ('reserved','processing','uncertain') and coalesce(u.started_at,u.created_at)<=clock_timestamp()-interval '15 minutes' and coalesce(u.lease_expires_at,'-infinity')<=clock_timestamp()
  and ((u.status='reserved' and u.dispatch_count=0 and not exists(select 1 from stepwise_usage.ai_call_receipts r where r.registered_event_id=u.id))
   or (u.status in ('processing','uncertain') and u.dispatch_count>0 and u.dispatch_count=(select count(*) from stepwise_usage.ai_call_receipts r where r.registered_event_id=u.id and r.recorded_at<=clock_timestamp()-interval '15 minutes')))
  union all
  select a.session_id,a.request_id,true,a.created_at from stepwise_usage.anonymous_events a
  where a.status in ('reserved','processing','uncertain') and coalesce(a.started_at,a.created_at)<=clock_timestamp()-interval '15 minutes' and coalesce(a.lease_expires_at,'-infinity')<=clock_timestamp()
  and ((a.status='reserved' and a.dispatch_count=0 and not exists(select 1 from stepwise_usage.ai_call_receipts r where r.anonymous_request_id=a.request_id))
   or (a.status in ('processing','uncertain') and a.dispatch_count>0 and a.dispatch_count=(select count(*) from stepwise_usage.ai_call_receipts r where r.anonymous_request_id=a.request_id and r.recorded_at<=clock_timestamp()-interval '15 minutes')))
 ) eligible order by created_at,request_id limit 1;
 if not found then return jsonb_build_object('decision','no_candidate'); end if;
 return stepwise_usage.recover_ai_request(c.actor,c.request_id,c.guest);
end $$;
revoke all on function stepwise_usage.recover_next_ai_request() from public,anon,authenticated,service_role;
-- Adjustments retain the original receipt and are not quota mutations.
create table stepwise_usage.ai_financial_adjustments (
 id uuid primary key, receipt_id uuid not null references stepwise_usage.ai_call_receipts(id) on delete cascade,
 delta_microusd bigint not null check(delta_microusd<>0),
 evidence_ref text not null check(evidence_ref ~ '^[A-Za-z0-9._:/-]{1,128}$'),
 operator_identity text not null default session_user, created_at timestamptz not null default clock_timestamp()
);
alter table stepwise_usage.ai_financial_adjustments enable row level security;
revoke all on stepwise_usage.ai_financial_adjustments from public,anon,authenticated,service_role;
create index ai_adjustments_receipt on stepwise_usage.ai_financial_adjustments(receipt_id);
create function stepwise_usage.adjust_ai_receipt(p_id uuid,p_receipt_id uuid,p_delta bigint,p_evidence text) returns jsonb language plpgsql set search_path='' as $$
declare r stepwise_usage.ai_call_receipts%rowtype; prior stepwise_usage.ai_financial_adjustments%rowtype; m date; st text; running numeric;
begin
 if p_id is null or p_receipt_id is null or p_delta is null or p_delta=0 or p_evidence is null or p_evidence !~ '^[A-Za-z0-9._:/-]{1,128}$' then raise exception 'invalid financial adjustment' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(703,pg_catalog.hashtext(p_id::text));
 select * into prior from stepwise_usage.ai_financial_adjustments where id=p_id;
 if found then return jsonb_build_object('decision',case when prior.receipt_id=p_receipt_id and prior.delta_microusd=p_delta and prior.evidence_ref=p_evidence then 'replay' else 'conflict' end); end if;
 select * into r from stepwise_usage.ai_call_receipts where id=p_receipt_id;
 if not found or r.recorded_at is null then return jsonb_build_object('decision','missing_receipt'); end if;
 if r.registered_event_id is not null then
  select budget_month,status into m,st from stepwise_usage.usage_events where id=r.registered_event_id for update;
 else
  select budget_month,status into m,st from stepwise_usage.anonymous_events where request_id=r.anonymous_request_id for update;
 end if;
 if st is distinct from 'completed' then return jsonb_build_object('decision','invalid_state'); end if;
 select coalesce(sum(delta_microusd),0) into running from stepwise_usage.ai_financial_adjustments where receipt_id=r.id;
 if r.actual_microusd::numeric+running+p_delta<0 then raise exception 'negative adjusted receipt' using errcode='23514'; end if;
 update stepwise_usage.budget_windows set spent_microusd=spent_microusd+p_delta where month_start=m;
 if not found then raise exception 'missing global budget' using errcode='23514'; end if;
 if r.anonymous_request_id is not null then
  update stepwise_usage.anonymous_budget_windows set spent_microusd=spent_microusd+p_delta where month_start=m;
  if not found then raise exception 'missing guest budget' using errcode='23514'; end if;
 end if;
 insert into stepwise_usage.ai_financial_adjustments(id,receipt_id,delta_microusd,evidence_ref) values(p_id,r.id,p_delta,p_evidence);
 return jsonb_build_object('decision','adjusted');
end $$;
revoke all on function stepwise_usage.adjust_ai_receipt(uuid,uuid,bigint,text) from public,anon,authenticated,service_role;
create trigger immutable_adjustment before update on stepwise_usage.ai_financial_adjustments for each row execute function stepwise_usage.immutable_pricing();
-- Prevent direct completed legacy claims from bypassing receipts; preserve already completed records.
create function stepwise_usage.reject_unreceipted_completion() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='completed' and old.status is distinct from 'completed' and old.dispatch_count=0 then raise exception 'unreceipted completion requires operator investigation' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function stepwise_usage.reject_unreceipted_completion() from public,anon,authenticated,service_role;
create trigger usage_require_receipt before update of status on stepwise_usage.usage_events for each row execute function stepwise_usage.reject_unreceipted_completion();
create trigger guest_require_receipt before update of status on stepwise_usage.anonymous_events for each row execute function stepwise_usage.reject_unreceipted_completion();

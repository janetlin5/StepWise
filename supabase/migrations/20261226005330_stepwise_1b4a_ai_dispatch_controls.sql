-- Phase 1B.4A: all provider dispatches require explicit database approval.
-- No spending, policy approval or enabled gate is seeded.
create table stepwise_usage.ai_dispatch_control (
 singleton boolean primary key default true check (singleton),
 enabled boolean not null default false,
 guest_enabled boolean not null default false,
 policy_version text check (policy_version ~ '^[a-zA-Z0-9._-]{1,64}$'),
 policy_sha256 bytea check (octet_length(policy_sha256)=32),
 check (not enabled or (policy_version is not null and policy_sha256 is not null))
);
insert into stepwise_usage.ai_dispatch_control(singleton) values(true);
alter table stepwise_usage.ai_dispatch_control enable row level security;
revoke all on stepwise_usage.ai_dispatch_control from public,anon,authenticated,service_role;

alter table stepwise_usage.usage_events
 add column dispatch_count integer not null default 0 check (dispatch_count between 0 and 5),
 add column dispatch_ceiling_microusd bigint not null default 0
  check (dispatch_ceiling_microusd >= 0 and dispatch_ceiling_microusd <= estimated_microusd),
 add constraint usage_dispatch_consistency check ((dispatch_count=0)=(dispatch_ceiling_microusd=0));
alter table stepwise_usage.anonymous_events
 add column dispatch_count integer not null default 0 check (dispatch_count between 0 and 5),
 add column dispatch_ceiling_microusd bigint not null default 0
  check (dispatch_ceiling_microusd >= 0 and dispatch_ceiling_microusd <= estimated_microusd),
 add constraint anonymous_dispatch_consistency check ((dispatch_count=0)=(dispatch_ceiling_microusd=0));

create function stepwise_usage.authorize_ai_dispatch(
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
 return jsonb_build_object('decision','authorized');
end $$;
create function public.stepwise_authorize_ai_dispatch(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,
 p_ordinal integer,p_estimate bigint,p_provider text,p_model text,p_policy_version text,p_policy_sha256 bytea
) returns jsonb language sql security invoker set search_path='' as $$
 select stepwise_usage.authorize_ai_dispatch(p_action,p_actor_id,p_request_id,p_guest,p_event_type,p_fingerprint,p_ordinal,p_estimate,p_provider,p_model,p_policy_version,p_policy_sha256);
$$;
revoke all on function stepwise_usage.authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea) from public,anon,authenticated,service_role;
revoke all on function public.stepwise_authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea) from public,anon,authenticated,service_role;
grant execute on function stepwise_usage.authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea) to service_role;
grant execute on function public.stepwise_authorize_ai_dispatch(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea) to service_role;

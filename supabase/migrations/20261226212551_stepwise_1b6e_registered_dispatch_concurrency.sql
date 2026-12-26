-- Phase 1B.6E: registered-account concurrency admission within existing dispatch RPC.
-- Nullable for historical rows. No backfill, grant expansion, or new public RPC.
alter table stepwise_usage.usage_events add column active_dispatch_slot smallint
 check (active_dispatch_slot is null or (active_dispatch_slot in (1,2) and status<>'reserved' and dispatch_count>0));
-- Terminal rows retain evidence but do not occupy slots. Partial unique index is
-- a fail-closed backstop, even if a transaction uses an older snapshot.
-- NULL historical pending rows are included in the bounded actor lookup.
create unique index usage_events_active_dispatch_slot_unique
 on stepwise_usage.usage_events(user_id,active_dispatch_slot)
 where status in ('processing','uncertain');

create or replace function stepwise_usage.authorize_ai_dispatch_v2(
 p_action text,p_actor_id uuid,p_request_id uuid,p_guest boolean,p_event_type text,p_fingerprint bytea,
 p_ordinal integer,p_estimate bigint,p_provider text,p_model text,p_policy_version text,p_policy_sha256 bytea,p_execution_id uuid,p_output_limit integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 g stepwise_usage.ai_dispatch_control%rowtype;
 u stepwise_usage.usage_events%rowtype;
 a stepwise_usage.anonymous_events%rowtype;
 b stepwise_usage.budget_windows%rowtype;
 ab stepwise_usage.anonymous_budget_windows%rowtype;
 m date; d date; ts timestamptz; n integer; ceiling bigint; reserved bigint; st text; outcome jsonb; rate jsonb; receipt_id uuid; owner_id uuid; lease timestamptz; pending_count integer; slot_one_used boolean; chosen_slot smallint;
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
  -- Account lock only for first dispatch, after identity/request and auth locks.
  -- Separate two-integer lock namespace from guest and financial adjustment locks.
  -- Never hold across provider work; index below is a second invariant.
  if p_ordinal=1 then perform pg_catalog.pg_advisory_xact_lock(704,pg_catalog.hashtext(p_actor_id::text)); end if;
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
 if not p_guest and n=0 then
  -- Count at most two unsettled requests, including pre-migration/legacy holds.
  -- Never ignore an uncertain or expired execution without settlement evidence.
  select count(*),coalesce(bool_or(active_dispatch_slot=1),false) into pending_count,slot_one_used
   from (select active_dispatch_slot from stepwise_usage.usage_events
     where user_id=p_actor_id and status in ('processing','uncertain') limit 2) pending;
  if pending_count>=2 then return jsonb_build_object('decision','concurrency_limited'); end if;
  chosen_slot:=case when slot_one_used then 2 else 1 end;
 end if;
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
  update stepwise_usage.usage_events set dispatch_count=n+1,dispatch_ceiling_microusd=ceiling+p_estimate,execution_id=p_execution_id,lease_expires_at=coalesce(lease,clock_timestamp()+interval '10 minutes'),active_dispatch_slot=case when n=0 then chosen_slot else u.active_dispatch_slot end where id=u.id;
 end if;
 insert into stepwise_usage.ai_call_receipts(registered_event_id,anonymous_request_id,ordinal,provider,requested_model,policy_version,policy_sha256,ceiling_microusd,authorized_at,execution_id,output_limit)
 values(case when not p_guest then u.id end,case when p_guest then a.request_id end,p_ordinal,p_provider,p_model,p_policy_version,p_policy_sha256,p_estimate,clock_timestamp(),p_execution_id,p_output_limit) returning id into receipt_id;
 return jsonb_build_object('decision','authorized','client_request_id',receipt_id);
end $$;

-- CREATE OR REPLACE preserves existing owner and ACL. Assert least privilege.
do $$ begin
 if has_function_privilege('anon','stepwise_usage.authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer)','EXECUTE')
 or has_function_privilege('authenticated','public.stepwise_authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer)','EXECUTE')
 or not has_function_privilege('service_role','public.stepwise_authorize_ai_dispatch_v2(text,uuid,uuid,boolean,text,bytea,integer,bigint,text,text,text,bytea,uuid,integer)','EXECUTE')
 or has_table_privilege('service_role','stepwise_usage.usage_events','UPDATE')
 then raise exception 'unexpected dispatch privileges';end if;
end $$;

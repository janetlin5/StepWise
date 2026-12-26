-- Phase 1B.5: owner-only operational assurance. No public API, scheduler, or paid infrastructure.
create index anonymous_events_budget_idx on stepwise_usage.anonymous_events(budget_month);

-- The report uses one statement snapshot; all amounts are integer micro-USD.
-- The budget month is the reservation's original UTC month, not the receipt date.
create function stepwise_usage.ai_operations_snapshot(p_month date default (date_trunc('month',now() at time zone 'UTC')::date))
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_month is null or p_month<>date_trunc('month',p_month::timestamp)::date then
  raise exception 'month must be the first UTC calendar day' using errcode='22023';
 end if;
 with events as (
  select id event_id,false guest,status,estimated_microusd,actual_microusd,input_tokens,output_tokens,dispatch_count,dispatch_ceiling_microusd,created_at,started_at,lease_expires_at
   from stepwise_usage.usage_events where budget_month=p_month
  union all
  select request_id,true,status,estimated_microusd,actual_microusd,input_tokens,output_tokens,dispatch_count,dispatch_ceiling_microusd,created_at,started_at,lease_expires_at
   from stepwise_usage.anonymous_events where budget_month=p_month
 ), evidence as (
  select e.*,r.n,r.measured,r.actual,r.inputs,r.outputs,r.ceiling,r.unmeasured_ceiling,r.adjustments,r.adjustment_count,r.operator_receipts,r.missing_request_ids,r.legacy_receipts,r.overrun_receipts,r.latest
  from events e
  cross join lateral (
   select count(*) n,count(c.recorded_at) measured,coalesce(sum(c.actual_microusd),0) actual,coalesce(sum(c.input_tokens),0) inputs,coalesce(sum(c.output_tokens),0) outputs,
    coalesce(sum(c.ceiling_microusd),0) ceiling,coalesce(sum(c.ceiling_microusd) filter(where c.recorded_at is null),0) unmeasured_ceiling,
    coalesce(sum(a.delta),0) adjustments,coalesce(sum(a.n),0) adjustment_count,count(*) filter(where c.source='operator') operator_receipts,
    count(*) filter(where c.source='provider' and c.provider_request_id is null) missing_request_ids,
    count(*) filter(where c.execution_id is null) legacy_receipts,
    count(*) filter(where c.actual_microusd>c.ceiling_microusd or c.output_tokens>c.output_limit or c.input_tokens>(stepwise_usage.policy_rate(c.policy_sha256,c.policy_version,c.requested_model)->>'maxInputTokens')::bigint) overrun_receipts,
    max(greatest(c.authorized_at,coalesce(c.recorded_at,c.authorized_at))) latest
   from stepwise_usage.ai_call_receipts c
   cross join lateral (select coalesce(sum(delta_microusd),0) delta,count(*) n from stepwise_usage.ai_financial_adjustments where receipt_id=c.id) a
   where (not e.guest and c.registered_event_id=e.event_id) or (e.guest and c.anonymous_request_id=e.event_id)
  ) r
 ), totals as (
  select scope,
   count(e.event_id) event_count,
   count(*) filter(where e.status='reserved') reserved_count,
   count(*) filter(where e.status='processing') processing_count,
   count(*) filter(where e.status='uncertain') uncertain_count,
   count(*) filter(where e.status='completed') completed_count,
   count(*) filter(where e.status='released') released_count,
   coalesce(sum(e.estimated_microusd) filter(where e.status in ('reserved','processing','uncertain')),0) pending_reservation,
   coalesce(sum(e.actual) filter(where e.status in ('reserved','processing','uncertain')),0) pending_measured,
   coalesce(sum(e.unmeasured_ceiling) filter(where e.status in ('reserved','processing','uncertain')),0) pending_unmeasured_ceiling,
   coalesce(sum(e.actual_microusd) filter(where e.status='completed'),0) completed_original,
   coalesce(sum(e.adjustments) filter(where e.status='completed'),0) completed_adjustments,
   coalesce(sum(e.adjustment_count),0) adjustment_count,
   coalesce(sum(e.n),0) receipts,coalesce(sum(e.measured),0) measured_receipts,
   coalesce(sum(e.operator_receipts),0) operator_receipts,coalesce(sum(e.missing_request_ids),0) missing_provider_request_ids,
   coalesce(sum(e.legacy_receipts),0) legacy_receipts,
   coalesce(sum(e.inputs),0) receipt_input_tokens,coalesce(sum(e.outputs),0) receipt_output_tokens,
   count(*) filter(where e.status in ('reserved','processing','uncertain') and greatest(coalesce(e.started_at,e.created_at),coalesce(e.latest,e.created_at))<=statement_timestamp()-interval '15 minutes' and coalesce(e.lease_expires_at,'-infinity')<=statement_timestamp()) stale_pending,
   count(*) filter(where e.status in ('reserved','processing','uncertain') and (e.status='reserved' and e.dispatch_count=0 and e.n=0 or e.status in ('processing','uncertain') and e.dispatch_count>0 and e.dispatch_count=e.n and e.measured=e.n) and greatest(coalesce(e.started_at,e.created_at),coalesce(e.latest,e.created_at))<=statement_timestamp()-interval '15 minutes' and coalesce(e.lease_expires_at,'-infinity')<=statement_timestamp()) recoverable,
   count(*) filter(where e.event_id is not null and (e.dispatch_count<>e.n or e.dispatch_ceiling_microusd<>e.ceiling or (e.status='completed' and e.dispatch_count>0 and (e.measured<>e.n or e.actual_microusd is distinct from e.actual or e.input_tokens is distinct from e.inputs or e.output_tokens is distinct from e.outputs)))) receipt_inconsistencies,
   count(*) filter(where e.status in ('processing','uncertain') and e.dispatch_count=0) legacy_unreceipted_holds,
   coalesce(sum(e.overrun_receipts),0) measured_overruns
  from (values ('global'),('guest')) as scopes(scope)
  left join evidence e on scope='global' or e.guest
  group by scope
 ), budgets as (
  select 'global' scope,limit_microusd,reserved_microusd,spent_microusd from stepwise_usage.budget_windows where month_start=p_month
  union all select 'guest',limit_microusd,reserved_microusd,spent_microusd from stepwise_usage.anonymous_budget_windows where month_start=p_month
 ), reports as (
  select t.scope, (to_jsonb(t)-'scope') || jsonb_build_object(
   'budget_configured',b.scope is not null,'limit_microusd',b.limit_microusd,'reserved_microusd',b.reserved_microusd,'spent_microusd',b.spent_microusd,
   'remaining_microusd',b.limit_microusd::numeric-b.reserved_microusd::numeric-b.spent_microusd::numeric,
   'utilization_basis_points',case when b.limit_microusd>0 then floor(10000*(b.reserved_microusd::numeric+b.spent_microusd::numeric)/b.limit_microusd) end,
   'reserved_difference',b.reserved_microusd::numeric-t.pending_reservation,
   'unattributed_spend',b.spent_microusd::numeric-t.completed_original-t.completed_adjustments,
   'stale_evidence_required',t.stale_pending-t.recoverable,
   'signals',jsonb_build_object(
    'budget_missing',b.scope is null,
    'budget_exhausted',coalesce(b.spent_microusd::numeric+b.reserved_microusd::numeric>=b.limit_microusd,false),
    'budget_overrun',coalesce(b.spent_microusd::numeric+b.reserved_microusd::numeric>b.limit_microusd,false),
    'budget_at_80_percent',coalesce(5*(b.spent_microusd::numeric+b.reserved_microusd::numeric)>=4*b.limit_microusd,false),
    'reservation_mismatch',case when b.scope is null then t.pending_reservation<>0 else b.reserved_microusd::numeric<>t.pending_reservation end,
    'retained_spend_exceeds_budget',case when b.scope is null then t.completed_original+t.completed_adjustments<>0 else b.spent_microusd::numeric<t.completed_original+t.completed_adjustments end,
    'unattributed_spend_requires_review',coalesce(b.spent_microusd::numeric>t.completed_original+t.completed_adjustments,false),
    'receipt_inconsistency',t.receipt_inconsistencies>0,
    'measured_overrun',t.measured_overruns>0,
    'stale_evidence_required',t.stale_pending>t.recoverable,
    'uncertain_usage',t.uncertain_count>0
   )) report
  from totals t left join budgets b using(scope)
 ), gate as (
  select g.enabled,g.guest_enabled,g.policy_version,exists(select 1 from stepwise_usage.ai_pricing_policies p where p.policy_sha256=g.policy_sha256 and p.policy_version=g.policy_version) registered
  from stepwise_usage.ai_dispatch_control g where singleton
 ), backlog as (
  select count(*) prior_month_pending,coalesce(sum(estimated_microusd),0) prior_month_reserved, min(created_at) oldest_prior_month_request
  from (
   select estimated_microusd,created_at from stepwise_usage.usage_events where budget_month<p_month and status in ('reserved','processing','uncertain')
   union all select estimated_microusd,created_at from stepwise_usage.anonymous_events where budget_month<p_month and status in ('reserved','processing','uncertain')
  ) x
 )
 select jsonb_build_object('month_utc',p_month,'observed_at',statement_timestamp(),
  'global',(select report from reports where scope='global'),'guest',(select report from reports where scope='guest'),
  'current_gate',coalesce((select jsonb_build_object('present',true,'enabled',enabled,'guest_enabled',guest_enabled,'policy_version',policy_version,'policy_registered',registered,'enabled_without_registered_policy',enabled and not registered) from gate),jsonb_build_object('present',false,'enabled',false,'guest_enabled',false,'policy_registered',false)),
  'prior_month_backlog',(select to_jsonb(backlog) from backlog)) into result;
 return result;
end $$;
revoke all on function stepwise_usage.ai_operations_snapshot(date) from public,anon,authenticated,service_role;

-- Explicit, bounded owner-only case queue. No prompt, email, fingerprint, network digest, or provider payload.
-- IDs are the minimal identifiers needed to call the existing recovery function.
create function stepwise_usage.ai_reconciliation_queue(p_limit integer default 50)
returns table(guest boolean,actor_id uuid,request_id uuid,budget_month date,status text,estimated_microusd bigint,
 measured_microusd numeric,unmeasured_ceiling_microusd numeric,dispatch_count integer,measured_count bigint,last_activity timestamptz,classification text)
language plpgsql stable security invoker set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'queue limit must be 1 to 100' using errcode='22023'; end if;
 return query
 with candidates as (
  select false g,u.user_id actor,u.request_id req,u.id parent,u.budget_month m,u.status st,u.estimated_microusd est,u.dispatch_count n,u.created_at created,u.started_at started,u.lease_expires_at lease
   from stepwise_usage.usage_events u where u.status in ('reserved','processing','uncertain')
  union all
  select true,a.session_id,a.request_id,a.request_id,a.budget_month,a.status,a.estimated_microusd,a.dispatch_count,a.created_at,a.started_at,a.lease_expires_at
   from stepwise_usage.anonymous_events a where a.status in ('reserved','processing','uncertain')
 ), evidence as (
  select c.*,x.total,x.measured,x.cost,x.ceiling,greatest(coalesce(c.started,c.created),coalesce(x.latest,c.created)) activity
  from candidates c cross join lateral (
   select count(*) total,count(r.recorded_at) measured,coalesce(sum(r.actual_microusd),0) cost,coalesce(sum(r.ceiling_microusd) filter(where r.recorded_at is null),0) ceiling,max(greatest(r.authorized_at,coalesce(r.recorded_at,r.authorized_at))) latest
   from stepwise_usage.ai_call_receipts r where (not c.g and r.registered_event_id=c.parent) or (c.g and r.anonymous_request_id=c.parent)
  ) x
 )
 select e.g,e.actor,e.req,e.m,e.st,e.est,e.cost,e.ceiling,e.n,e.measured,e.activity,
  case when e.st='reserved' and e.n=0 and e.total=0 then 'recover_expired_reservation'
   when e.st in ('processing','uncertain') and e.n>0 and e.total=e.n and e.measured=e.n then 'recover_measured_receipts'
   else 'operator_evidence_required' end
 from evidence e
 where e.activity<=statement_timestamp()-interval '15 minutes' and coalesce(e.lease,'-infinity')<=statement_timestamp()
 order by e.activity,e.g,e.req limit p_limit;
end $$;
revoke all on function stepwise_usage.ai_reconciliation_queue(integer) from public,anon,authenticated,service_role;

-- Emergency stop is deliberately one-way, serialized with existing dispatch admission.
create table stepwise_usage.ai_emergency_stop_log(
 id uuid primary key,
 reason text not null check(reason in ('suspected_abuse','budget_anomaly','provider_incident','reconciliation_failure','manual_safety_stop','synthetic_test')),
 prior_enabled boolean not null,prior_guest_enabled boolean not null,
 operator_identity text not null default session_user,
 created_at timestamptz not null default clock_timestamp()
);
alter table stepwise_usage.ai_emergency_stop_log enable row level security;
revoke all on stepwise_usage.ai_emergency_stop_log from public,anon,authenticated,service_role;
create function stepwise_usage.reject_stop_log_change() returns trigger language plpgsql security invoker set search_path='' as $$
begin raise exception 'emergency stop audit is append-only' using errcode='23514'; end $$;
revoke all on function stepwise_usage.reject_stop_log_change() from public,anon,authenticated,service_role;
create trigger emergency_stop_log_immutable before update or delete on stepwise_usage.ai_emergency_stop_log for each row execute function stepwise_usage.reject_stop_log_change();
create function stepwise_usage.stop_paid_ai(p_id uuid,p_reason text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare g stepwise_usage.ai_dispatch_control%rowtype; previous stepwise_usage.ai_emergency_stop_log%rowtype;
begin
 if p_id is null or p_reason is null or p_reason not in ('suspected_abuse','budget_anomaly','provider_incident','reconciliation_failure','manual_safety_stop','synthetic_test') then raise exception 'invalid emergency stop' using errcode='22023'; end if;
 select * into g from stepwise_usage.ai_dispatch_control where singleton for update;
 if not found then raise exception 'dispatch control missing' using errcode='23514'; end if;
 select * into previous from stepwise_usage.ai_emergency_stop_log where id=p_id;
 if found then
  return jsonb_build_object('decision',case when previous.reason=p_reason then 'replay' else 'conflict' end,'enabled',g.enabled,'guest_enabled',g.guest_enabled);
 end if;
 update stepwise_usage.ai_dispatch_control set enabled=false,guest_enabled=false where singleton;
 insert into stepwise_usage.ai_emergency_stop_log(id,reason,prior_enabled,prior_guest_enabled) values(p_id,p_reason,g.enabled,g.guest_enabled);
 return jsonb_build_object('decision','stopped','enabled',false,'guest_enabled',false);
end $$;
revoke all on function stepwise_usage.stop_paid_ai(uuid,text) from public,anon,authenticated,service_role;

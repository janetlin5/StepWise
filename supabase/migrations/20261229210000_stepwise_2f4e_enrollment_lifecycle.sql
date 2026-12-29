-- Closed enrollment lifecycle. No activation, credential, account, provider, or scheduler.
-- Preserve original history: a renewal is a new review linked to its predecessor.
alter table stepwise_enrollment.reviewed_evidence
 add column renewal_of uuid unique references stepwise_enrollment.reviewed_evidence(review_id),
 add column retention_hold boolean not null default false;
alter table stepwise_enrollment.reviewed_evidence drop constraint reviewed_evidence_subject_ref_key;
create unique index reviewed_evidence_initial_subject_idx on stepwise_enrollment.reviewed_evidence(subject_ref) where renewal_of is null;
create index reviewed_evidence_subject_idx on stepwise_enrollment.reviewed_evidence(subject_ref);
alter table stepwise_enrollment.invitation drop constraint invitation_target_account_id_key;
alter table stepwise_enrollment.provisioning_intent drop constraint provisioning_intent_target_account_id_key;
create unique index invitation_pending_target_idx on stepwise_enrollment.invitation(target_account_id) where consumed_at is null;
create unique index provisioning_pending_target_idx on stepwise_enrollment.provisioning_intent(target_account_id) where finalized_at is null;
create index invitation_target_idx on stepwise_enrollment.invitation(target_account_id);
create index provisioning_target_idx on stepwise_enrollment.provisioning_intent(target_account_id);

-- Keep the existing audited state transitions as internal owner-only functions.
alter function stepwise_enrollment.prepare_provisioning(uuid,uuid,uuid,uuid,bytea,bytea,timestamptz) rename to prepare_provisioning_internal;
alter function stepwise_enrollment.finalize_provisioning(uuid,uuid,uuid,bytea,bytea) rename to finalize_provisioning_internal;
create function stepwise_enrollment.prepare_provisioning(p_review uuid,p_subject uuid,p_target uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea,p_expires timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from stepwise_enrollment.reviewed_evidence where review_id=p_review and renewal_of is null for update;
 if not found then return false;end if;
 if exists(select from stepwise_enrollment.provisioning_intent where target_account_id=p_target and review_id<>p_review) then return false;end if;
 return coalesce(stepwise_enrollment.prepare_provisioning_internal(p_review,p_subject,p_target,p_request,p_invite_digest,p_proof_digest,p_expires),false);
end $$;
create function stepwise_enrollment.finalize_provisioning(p_review uuid,p_subject uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from stepwise_enrollment.reviewed_evidence where review_id=p_review and renewal_of is null for update;
 if not found then return false;end if;
 return coalesce(stepwise_enrollment.finalize_provisioning_internal(p_review,p_subject,p_request,p_invite_digest,p_proof_digest),false);
end $$;

-- Re-review after natural expiry only. Never reopen an explicitly withdrawn
-- approval. Fresh evidence/notice and same subject/account required.
create function stepwise_enrollment.prepare_renewal(p_old uuid,p_new uuid,p_subject uuid,p_target uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea,p_expires timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare old_r stepwise_enrollment.reviewed_evidence%rowtype; new_r stepwise_enrollment.reviewed_evidence%rowtype;
begin
 select * into old_r from stepwise_enrollment.reviewed_evidence where review_id=p_old for update;
 if not found or old_r.revoked_at is not null or old_r.expires_at>clock_timestamp() or old_r.subject_ref<>p_subject then return false;end if;
 select * into new_r from stepwise_enrollment.reviewed_evidence where review_id=p_new for update;
 if not found or new_r.renewal_of is distinct from p_old or new_r.subject_ref<>p_subject
 or new_r.age_verified_at<old_r.expires_at or new_r.learner_notice_at<old_r.expires_at
 or (new_r.guardian_verified_at is not null and new_r.guardian_verified_at<old_r.expires_at) then return false;end if;
 if not exists(select from stepwise_auth.tutor_eligibility e join stepwise_enrollment.provisioning_intent i on i.review_id=e.evidence_ref
 where e.user_id=p_target and e.evidence_ref=p_old and e.revoked_at is null and e.expires_at<=clock_timestamp()
 and i.target_account_id=p_target and i.finalized_at is not null) then return false;end if;
 return coalesce(stepwise_enrollment.prepare_provisioning_internal(p_new,p_subject,p_target,p_request,p_invite_digest,p_proof_digest,p_expires),false);
end $$;
create function stepwise_enrollment.finalize_renewal(p_old uuid,p_new uuid,p_subject uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea)
returns boolean language plpgsql security invoker set search_path='' as $$
declare old_r stepwise_enrollment.reviewed_evidence%rowtype; new_r stepwise_enrollment.reviewed_evidence%rowtype; i stepwise_enrollment.provisioning_intent%rowtype; actor uuid:=auth.uid();
begin
 if actor is null or p_old is null or p_new is null or p_subject is null or p_request is null or p_invite_digest is null or p_proof_digest is null or octet_length(p_invite_digest)<>32 or octet_length(p_proof_digest)<>32 or not stepwise_auth.active_account_session() then return false;end if;
 select * into old_r from stepwise_enrollment.reviewed_evidence where review_id=p_old for update;
 if not found or old_r.subject_ref<>p_subject then return false;end if;
 select * into new_r from stepwise_enrollment.reviewed_evidence where review_id=p_new for update;
 if not found or new_r.renewal_of is distinct from p_old or new_r.subject_ref<>p_subject or new_r.revoked_at is not null
 or new_r.age_verified_at<old_r.expires_at or new_r.learner_notice_at<old_r.expires_at
 or (new_r.guardian_verified_at is not null and new_r.guardian_verified_at<old_r.expires_at) then return false;end if;
 select * into i from stepwise_enrollment.provisioning_intent where review_id=p_new for update;
 if not found or i.target_account_id<>actor or i.request_id<>p_request then return false;end if;
 if i.finalized_at is not null then return exists(select from stepwise_auth.tutor_eligibility where user_id=actor and evidence_ref=p_new) and stepwise_auth.tutor_eligibility_current(actor);end if;
 if old_r.revoked_at is not null or old_r.expires_at>clock_timestamp() then return false;end if;
 -- Delete/replace the single current eligibility projection only. Reviews,
 -- proof claims, invitations and the predecessor link remain for audit.
 begin
  delete from stepwise_auth.tutor_eligibility where user_id=actor and evidence_ref=p_old and revoked_at is null and expires_at<=clock_timestamp();
  if not found then return false;end if;
  if stepwise_enrollment.finalize_provisioning_internal(p_new,p_subject,p_request,p_invite_digest,p_proof_digest) is distinct from true then raise exception using errcode='P0002', message='renewal denied';end if;
  update stepwise_enrollment.reviewed_evidence set revoked_at=clock_timestamp(),revoked_by=actor where review_id=p_old;
 exception when no_data_found then return false;end;
 return true;
end $$;

-- Account-level learner withdrawal follows the current consent projection,
-- including a concurrently completed renewal. Lock predecessor before successor.
create function stepwise_enrollment.withdraw_current_consent()
returns boolean language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); candidate uuid; current_ref uuid;
begin
 if actor is null or not stepwise_auth.active_account_session() then return false;end if;
 -- At most one renewal can be prepared against an expired predecessor; bound
 -- retries, with a false result requiring the caller to retry rather than claim success.
 for attempt in 1..3 loop
  select evidence_ref into candidate from stepwise_auth.tutor_eligibility where user_id=actor;
  if not found then return false;end if;
  perform 1 from stepwise_enrollment.reviewed_evidence where review_id=candidate for update;
  if not found then return false;end if;
  select evidence_ref into current_ref from stepwise_auth.tutor_eligibility where user_id=actor;
  if not found then return false;end if;
  if current_ref=candidate then return stepwise_enrollment.withdraw_provisioning(candidate);end if;
 end loop;
 return false;
end $$;

-- Retention is deliberately owner-approved, bounded, and initially disabled.
create table stepwise_enrollment.retention_control (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 grace_days integer not null default 30 check(grace_days between 30 and 365),
 approval_ref uuid,
 check(not enabled or approval_ref is not null)
);
insert into stepwise_enrollment.retention_control(singleton) values(true);
alter table stepwise_enrollment.retention_control enable row level security;
revoke all on stepwise_enrollment.retention_control from public,anon,authenticated,service_role,supabase_auth_admin;

-- Preserve held, linked, finalized or still-existing Auth accounts.
-- No implicit approval, no automatic scheduler and no deletion of Auth users.
create or replace function stepwise_enrollment.purge_expired_unlinked_review(p_review uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; days integer;
begin
 select grace_days into days from stepwise_enrollment.retention_control where singleton and enabled and approval_ref is not null for share;
 if not found then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.expires_at>clock_timestamp()-make_interval(days=>days) or r.renewal_of is not null or r.retention_hold
 or exists(select from stepwise_enrollment.reviewed_evidence where renewal_of=p_review)
 or exists(select from stepwise_auth.tutor_eligibility where evidence_ref=p_review)
 or exists(select from stepwise_enrollment.auth_operation where review_id=p_review)
 or exists(select from stepwise_enrollment.provisioning_intent i left join auth.users u on u.id=i.target_account_id where i.review_id=p_review and (i.finalized_at is not null or u.id is not null))
 or exists(select from stepwise_enrollment.invitation i left join auth.users u on u.id=i.target_account_id where i.review_id=p_review and (i.consumed_at is not null or u.id is not null)) then return false;end if;
 delete from stepwise_enrollment.reviewed_evidence where review_id=p_review;
 return found;
end $$;

create function stepwise_enrollment.purge_expired_batch(p_limit integer)
returns integer language plpgsql security invoker set search_path='' as $$
declare candidate uuid; days integer; removed integer:=0;
begin
 if p_limit is null or p_limit<1 or p_limit>100 then return 0;end if;
 select grace_days into days from stepwise_enrollment.retention_control where singleton and enabled and approval_ref is not null for share;
 if not found then return 0;end if;
 for candidate in select r.review_id from stepwise_enrollment.reviewed_evidence r
 where r.expires_at<=clock_timestamp()-make_interval(days=>days) and not r.retention_hold and r.renewal_of is null
 and not exists(select from stepwise_enrollment.reviewed_evidence where renewal_of=r.review_id)
 and not exists(select from stepwise_auth.tutor_eligibility where evidence_ref=r.review_id)
 and not exists(select from stepwise_enrollment.auth_operation where review_id=r.review_id)
 and not exists(select from stepwise_enrollment.provisioning_intent i left join auth.users u on u.id=i.target_account_id where i.review_id=r.review_id and (i.finalized_at is not null or u.id is not null))
 and not exists(select from stepwise_enrollment.invitation i left join auth.users u on u.id=i.target_account_id where i.review_id=r.review_id and (i.consumed_at is not null or u.id is not null))
 order by r.expires_at,r.review_id limit p_limit for update of r skip locked
 loop if stepwise_enrollment.purge_expired_unlinked_review(candidate) then removed:=removed+1;end if;end loop;
 return removed;
end $$;

create function stepwise_enrollment.enrollment_health()
returns jsonb language sql volatile security invoker set search_path='' as $$
 select jsonb_build_object(
 'approved_methods',(select count(*) from stepwise_enrollment.verification_method where enabled and approved_at<=clock_timestamp() and expires_at>clock_timestamp()),
 'active_operators',(select count(*) from stepwise_enrollment.enrollment_operator where enabled and approved_at<=clock_timestamp() and expires_at>clock_timestamp()),
 'pending_intents',(select count(*) from stepwise_enrollment.provisioning_intent where finalized_at is null and expires_at>clock_timestamp()),
 'expired_intents',(select count(*) from stepwise_enrollment.provisioning_intent where finalized_at is null and expires_at<=clock_timestamp()),
 'orphaned_intents',(select count(*) from stepwise_enrollment.provisioning_intent i where i.finalized_at is null and not exists(select from auth.users u where u.id=i.target_account_id)),
 'renewals',(select count(*) from stepwise_enrollment.reviewed_evidence where renewal_of is not null),
 'retention_enabled',coalesce((select enabled from stepwise_enrollment.retention_control where singleton),false),
 'paid_dispatch',coalesce((select enabled from stepwise_usage.ai_dispatch_control),true),
 'guest_dispatch',coalesce((select guest_enabled from stepwise_usage.ai_dispatch_control),true))
$$;

revoke all on function stepwise_enrollment.prepare_provisioning(uuid,uuid,uuid,uuid,bytea,bytea,timestamptz),
stepwise_enrollment.finalize_provisioning(uuid,uuid,uuid,bytea,bytea),
stepwise_enrollment.prepare_renewal(uuid,uuid,uuid,uuid,uuid,bytea,bytea,timestamptz),
stepwise_enrollment.finalize_renewal(uuid,uuid,uuid,uuid,bytea,bytea),
stepwise_enrollment.withdraw_current_consent(),stepwise_enrollment.purge_expired_unlinked_review(uuid),stepwise_enrollment.purge_expired_batch(integer),stepwise_enrollment.enrollment_health()
from public,anon,authenticated,service_role,supabase_auth_admin;
do $$ begin
 if exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'closed dispatch required';end if;
end $$;

-- Durable pre-call reservation and post-call reconciliation for new Auth
-- accounts. Never creates/deletes a managed Auth user or sends an email.
create table stepwise_enrollment.auth_operation (
 request_id uuid primary key,
 review_id uuid not null unique references stepwise_enrollment.reviewed_evidence(review_id),
 operator_id uuid not null,
 reserved_at timestamptz not null,
 expires_at timestamptz not null,
 target_account_id uuid unique,
 observed_at timestamptz,
 canceled_at timestamptz,
 delivery_ref uuid unique,
 delivered_at timestamptz,
 check((delivery_ref is null and delivered_at is null) or (delivery_ref is not null and observed_at is not null and delivered_at is not null and isfinite(delivered_at) and delivered_at>=observed_at and delivered_at<expires_at)),
 check(isfinite(reserved_at) and isfinite(expires_at) and expires_at>reserved_at and expires_at<=reserved_at+interval '15 minutes'),
 check((target_account_id is null and observed_at is null) or (target_account_id is not null and observed_at is not null and isfinite(observed_at) and observed_at>=reserved_at and observed_at<expires_at)),
 check(canceled_at is null or (isfinite(canceled_at) and canceled_at>=reserved_at))
);
alter table stepwise_enrollment.auth_operation enable row level security;
revoke all on stepwise_enrollment.auth_operation from public,anon,authenticated,service_role,supabase_auth_admin;
create function stepwise_enrollment.reserve_auth_operation(p_review uuid,p_request uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); r stepwise_enrollment.reviewed_evidence%rowtype; ts timestamptz; op stepwise_enrollment.auth_operation%rowtype;
begin
 if p_request is null or not stepwise_enrollment.operator_session_current(actor) then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.renewal_of is not null or r.revoked_at is not null or r.reviewer_ref<>actor then return false;end if;
 perform 1 from stepwise_enrollment.verification_method where method_version=r.method_version and enabled and approved_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found then return false;end if;
 ts:=clock_timestamp();
 if r.reviewed_at>ts or r.expires_at<=ts then return false;end if;
 select * into op from stepwise_enrollment.auth_operation where review_id=p_review;
 if found then return op.request_id=p_request and op.operator_id=actor and op.canceled_at is null and op.expires_at>ts;end if;
 if exists(select from stepwise_enrollment.provisioning_intent where review_id=p_review) then return false;end if;
 insert into stepwise_enrollment.auth_operation(request_id,review_id,operator_id,reserved_at,expires_at) values(p_request,p_review,actor,ts,least(r.expires_at,ts+interval '15 minutes')) on conflict do nothing;
 return found;
end $$;
-- Only observe the unique account with a service-controlled creation marker;
-- never match by email or trust raw_user_meta_data. The future Auth driver must
-- set app_metadata at creation, never attach a marker to an existing account.
create function stepwise_enrollment.observe_auth_operation(p_review uuid,p_request uuid,p_target uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); r stepwise_enrollment.reviewed_evidence%rowtype; op stepwise_enrollment.auth_operation%rowtype; ts timestamptz;
begin
 if p_target is null or p_request is null or p_target=actor or not stepwise_enrollment.operator_session_current(actor) then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.revoked_at is not null or r.reviewer_ref<>actor then return false;end if;
 select * into op from stepwise_enrollment.auth_operation where review_id=p_review for update;
 ts:=clock_timestamp();
 if not found or op.request_id<>p_request or op.operator_id<>actor or op.canceled_at is not null or op.expires_at<=ts then return false;end if;
 perform 1 from auth.users where id=p_target and not is_anonymous and deleted_at is null
 and created_at>=op.reserved_at and created_at<=ts
 and raw_app_meta_data->>'stepwise_enrollment_operation'=p_request::text for key share;
 if not found then return false;end if;
 if (select count(*) from auth.users where raw_app_meta_data->>'stepwise_enrollment_operation'=p_request::text)<>1 then return false;end if;
 if op.target_account_id is not null then return op.target_account_id=p_target;end if;
 begin
  update stepwise_enrollment.auth_operation set target_account_id=p_target,observed_at=ts where request_id=p_request;
 exception when unique_violation then return false;end;
 return true;
end $$;
-- Operational path must reconcile account first; old primitives remain
-- owner-only for regression and are not exposed to any browser/API role.
create function stepwise_enrollment.prepare_observed_account(p_review uuid,p_subject uuid,p_target uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea,p_expires timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found then return false;end if;
 perform 1 from stepwise_enrollment.auth_operation where review_id=p_review and request_id=p_request and target_account_id=p_target
 and operator_id=auth.uid() and observed_at is not null and canceled_at is null and expires_at>clock_timestamp() and p_expires<=expires_at for update;
 if not found then return false;end if;
 return stepwise_enrollment.prepare_provisioning(p_review,p_subject,p_target,p_request,p_invite_digest,p_proof_digest,p_expires);
end $$;
-- Compensation is fail closed: revoke the review; retain the operation for
-- manual reconciliation. Never automatically delete an ambiguous Auth account.
create function stepwise_enrollment.cancel_auth_operation(p_review uuid,p_request uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); op stepwise_enrollment.auth_operation%rowtype;
begin
 if not stepwise_enrollment.operator_session_current(actor) then return false;end if;
 perform 1 from stepwise_enrollment.reviewed_evidence where review_id=p_review and reviewer_ref=actor for update;
 if not found then return false;end if;
 select * into op from stepwise_enrollment.auth_operation where review_id=p_review and request_id=p_request and operator_id=actor for update;
 if not found then return false;end if;
 if not stepwise_enrollment.revoke_review(p_review,actor) then return false;end if;
 update stepwise_enrollment.auth_operation set canceled_at=coalesce(canceled_at,clock_timestamp()) where request_id=p_request;
 return true;
end $$;
create function stepwise_enrollment.auth_operation_health()
returns jsonb language sql volatile security invoker set search_path='' as $$
 select jsonb_build_object('reserved_unobserved',count(*) filter(where observed_at is null and canceled_at is null),
 'expired_unobserved',count(*) filter(where observed_at is null and canceled_at is null and expires_at<=clock_timestamp()),
 'canceled_observed',count(*) filter(where observed_at is not null and canceled_at is not null),
 'observed_missing_account',count(*) filter(where observed_at is not null and not exists(select from auth.users u where u.id=op.target_account_id)))
 from stepwise_enrollment.auth_operation op
$$;
revoke all on function stepwise_enrollment.reserve_auth_operation(uuid,uuid),stepwise_enrollment.observe_auth_operation(uuid,uuid,uuid),
 stepwise_enrollment.prepare_observed_account(uuid,uuid,uuid,uuid,bytea,bytea,timestamptz),stepwise_enrollment.cancel_auth_operation(uuid,uuid),
 stepwise_enrollment.auth_operation_health() from public,anon,authenticated,service_role,supabase_auth_admin;

-- Record an opaque delivery receipt, never the destination or raw secret.
create function stepwise_enrollment.record_invitation_delivery(p_review uuid,p_request uuid,p_delivery uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); op stepwise_enrollment.auth_operation%rowtype; ts timestamptz;
begin
 if p_delivery is null or not stepwise_enrollment.operator_session_current(actor) then return false;end if;
 perform 1 from stepwise_enrollment.reviewed_evidence where review_id=p_review and reviewer_ref=actor and revoked_at is null for update;
 if not found then return false;end if;
 select * into op from stepwise_enrollment.auth_operation where review_id=p_review and request_id=p_request and operator_id=actor for update;
 ts:=clock_timestamp();
 if not found or op.observed_at is null or op.canceled_at is not null or op.expires_at<=ts then return false;end if;
 if not exists(select from stepwise_enrollment.provisioning_intent where review_id=p_review and request_id=p_request and target_account_id=op.target_account_id and expires_at>ts) then return false;end if;
 if op.delivery_ref is not null then return op.delivery_ref=p_delivery;end if;
 begin
  update stepwise_enrollment.auth_operation set delivery_ref=p_delivery,delivered_at=ts where request_id=p_request;
 exception when unique_violation then return false;end;
 return true;
end $$;
create function stepwise_enrollment.finalize_observed_account(p_review uuid,p_subject uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if not stepwise_auth.active_account_session() then return false;end if;
 perform 1 from stepwise_enrollment.reviewed_evidence where review_id=p_review and revoked_at is null for update;
 if not found then return false;end if;
 perform 1 from stepwise_enrollment.auth_operation where review_id=p_review and request_id=p_request and target_account_id=auth.uid()
 and delivered_at is not null and canceled_at is null for update;
 if not found then return false;end if;
 return stepwise_enrollment.finalize_provisioning(p_review,p_subject,p_request,p_invite_digest,p_proof_digest);
end $$;
revoke all on function stepwise_enrollment.record_invitation_delivery(uuid,uuid,uuid),
 stepwise_enrollment.finalize_observed_account(uuid,uuid,uuid,bytea,bytea) from public,anon,authenticated,service_role,supabase_auth_admin;

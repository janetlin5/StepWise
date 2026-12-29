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
alter function stepwise_enrollment.finalize_provisioning(uuid,uuid,uuid,uuid,bytea,bytea) rename to finalize_provisioning_internal;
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
 if actor is null or not stepwise_auth.active_account_session() then return false;end if;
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
  if not stepwise_enrollment.finalize_provisioning_internal(p_new,p_subject,p_request,p_invite_digest,p_proof_digest) then raise exception using errcode='P0002', message='renewal denied';end if;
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
stepwise_enrollment.finalize_provisioning(uuid,uuid,uuid,uuid,bytea,bytea),
stepwise_enrollment.prepare_renewal(uuid,uuid,uuid,uuid,uuid,bytea,bytea,timestamptz),
stepwise_enrollment.finalize_renewal(uuid,uuid,uuid,uuid,bytea,bytea),
stepwise_enrollment.withdraw_current_consent(),stepwise_enrollment.purge_expired_unlinked_review(uuid),stepwise_enrollment.purge_expired_batch(integer),stepwise_enrollment.enrollment_health()
from public,anon,authenticated,service_role,supabase_auth_admin;
do $$ begin
 if exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'closed dispatch required';end if;
end $$;

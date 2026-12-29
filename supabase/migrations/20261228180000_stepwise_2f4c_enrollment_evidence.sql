-- Closed provider-independent, US-only enrollment foundation.
-- No public endpoint, actual verification, account creation or grant of eligibility.
create table stepwise_enrollment.reviewed_evidence (
 review_id uuid primary key,
 subject_ref uuid not null unique,
 reviewer_ref uuid not null,
 jurisdiction text not null check (jurisdiction='US'),
 age_band text not null check (age_band in ('13_17','18_plus')),
 policy_version text not null check (policy_version='pilot-enrollment-v1'),
 method_version text not null check (method_version ~ '^[a-zA-Z0-9._-]{1,64}$'),
 age_evidence_ref uuid not null unique,
 age_verified_at timestamptz not null,
 guardian_evidence_ref uuid unique,
 guardian_verified_at timestamptz,
 learner_notice_at timestamptz not null,
 reviewed_at timestamptz not null,
 expires_at timestamptz not null,
 revoked_at timestamptz,
 revoked_by uuid,
 check (isfinite(age_verified_at) and isfinite(learner_notice_at) and isfinite(reviewed_at) and isfinite(expires_at)
   and age_verified_at<=reviewed_at and learner_notice_at<=reviewed_at
   and expires_at>reviewed_at and expires_at<=reviewed_at+interval '30 days'),
 check ((age_band='13_17' and guardian_evidence_ref is not null and guardian_evidence_ref<>age_evidence_ref
   and guardian_verified_at is not null and isfinite(guardian_verified_at) and guardian_verified_at<=reviewed_at)
   or (age_band='18_plus' and guardian_evidence_ref is null and guardian_verified_at is null)),
 check ((revoked_at is null and revoked_by is null) or
   (revoked_at is not null and revoked_by is not null and isfinite(revoked_at) and revoked_at>=reviewed_at))
);
create table stepwise_enrollment.invitation (
 review_id uuid primary key references stepwise_enrollment.reviewed_evidence(review_id) on delete cascade,
 target_account_id uuid not null unique,
 issued_by uuid not null,
 token_digest bytea unique,
 issued_at timestamptz not null,
 expires_at timestamptz not null,
 consumed_at timestamptz,
 check (isfinite(issued_at) and isfinite(expires_at) and expires_at>issued_at and expires_at<=issued_at+interval '24 hours'),
 check ((consumed_at is null and token_digest is not null and octet_length(token_digest)=32)
   or (consumed_at is not null and isfinite(consumed_at) and consumed_at>=issued_at and consumed_at<expires_at and token_digest is null))
);
alter table stepwise_enrollment.reviewed_evidence enable row level security;
alter table stepwise_enrollment.invitation enable row level security;
revoke all on table stepwise_enrollment.reviewed_evidence,stepwise_enrollment.invitation
 from public,anon,authenticated,service_role,supabase_auth_admin;

-- The owner supplies opaque references only after external independent review.
-- A future reviewed provisioning service must authenticate the operator and the
-- binding of subject_ref to target_account_id. This phase does NOT provide it.
create function stepwise_enrollment.issue_invitation(p_review uuid,p_subject uuid,p_target uuid,p_digest bytea,p_operator uuid,p_expires timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; ts timestamptz;
begin
 if p_review is null or p_subject is null or p_target is null or p_operator is null or p_digest is null or octet_length(p_digest)<>32 or p_expires is null then return false; end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 ts:=clock_timestamp();
 if not found or r.subject_ref<>p_subject or r.revoked_at is not null or r.reviewed_at>ts or r.expires_at<=ts
   or not isfinite(p_expires) or p_expires<=ts or p_expires>least(r.expires_at,ts+interval '24 hours') then return false;end if;
 insert into stepwise_enrollment.invitation(review_id,target_account_id,issued_by,token_digest,issued_at,expires_at)
 values(p_review,p_target,p_operator,p_digest,ts,p_expires) on conflict do nothing;
 return found;
end $$;

-- Atomic one-time consumption; no Auth mutation, no eligibility write.
-- A digest is a SHA-256 of a high-entropy token supplied by a future trusted
-- service; raw secrets never enter SQL. Matching opaque subject is not proof.
create function stepwise_enrollment.consume_invitation(p_review uuid,p_subject uuid,p_target uuid,p_digest bytea)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; i stepwise_enrollment.invitation%rowtype; ts timestamptz;
begin
 if p_review is null or p_subject is null or p_target is null or p_digest is null or octet_length(p_digest)<>32 then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.subject_ref<>p_subject or r.revoked_at is not null then return false;end if;
 select * into i from stepwise_enrollment.invitation where review_id=p_review for update;
 ts:=clock_timestamp();
 if not found or i.target_account_id<>p_target or i.consumed_at is not null or i.token_digest is distinct from p_digest
   or i.issued_at>ts or i.expires_at<=ts or r.reviewed_at>ts or r.expires_at<=ts then return false;end if;
 update stepwise_enrollment.invitation set consumed_at=ts,token_digest=null where review_id=p_review;
 return found;
end $$;

-- Serialize against issue/consume, and share the existing paid dispatch's
-- eligibility-row lock. Already-admitted external calls cannot be recalled.
create function stepwise_enrollment.revoke_review(p_review uuid,p_operator uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; ts timestamptz;
begin
 if p_review is null or p_operator is null then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found then return false;end if;
 if r.revoked_at is not null then return true;end if;
 ts:=clock_timestamp();
 if r.reviewed_at>ts then return false;end if;
 update stepwise_auth.tutor_eligibility set revoked_at=ts where evidence_ref=p_review and revoked_at is null and reviewed_at<=ts;
 update stepwise_enrollment.reviewed_evidence set revoked_at=ts,revoked_by=p_operator where review_id=p_review;
 return true;
end $$;

-- Restrict cleanup to a specific expired, unlinked review after a provisional
-- 30-day grace period. No scheduler or bulk erase is enabled. An approved
-- privacy retention/erasure procedure must supersede this before real enrollment.
create function stepwise_enrollment.purge_expired_unlinked_review(p_review uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype;
begin
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.expires_at>clock_timestamp()-interval '30 days'
   or exists(select from stepwise_auth.tutor_eligibility where evidence_ref=p_review) then return false;end if;
 delete from stepwise_enrollment.reviewed_evidence where review_id=p_review;
 return found;
end $$;

-- New eligibility requires matching account-bound reviewed evidence AND
-- consumed invite. A legacy owner-inserted eligibility row is not sufficient.
-- No approval writer is introduced: the future provisioner requires review.
create or replace function stepwise_auth.tutor_eligibility_current(p_user_id uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
 select exists(select 1 from stepwise_auth.tutor_eligibility e join auth.users u on u.id=e.user_id
   join stepwise_enrollment.reviewed_evidence r on r.review_id=e.evidence_ref
   join stepwise_enrollment.invitation i on i.review_id=r.review_id and i.target_account_id=e.user_id
   where e.user_id=p_user_id and e.policy_version='pilot-eligibility-v1' and r.policy_version='pilot-enrollment-v1'
     and r.age_band=e.age_band and r.learner_notice_at=e.learner_notice_accepted_at
     and r.guardian_verified_at is not distinct from e.guardian_confirmed_at
     and r.reviewed_at=e.reviewed_at and e.expires_at<=r.expires_at
     and i.consumed_at is not null and i.consumed_at<=clock_timestamp()
     and r.revoked_at is null and e.revoked_at is null
     and e.reviewed_at<=clock_timestamp() and e.expires_at>clock_timestamp()
     and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()))
$$;
revoke all on function stepwise_enrollment.issue_invitation(uuid,uuid,uuid,bytea,uuid,timestamptz),
 stepwise_enrollment.consume_invitation(uuid,uuid,uuid,bytea),stepwise_enrollment.revoke_review(uuid,uuid),stepwise_enrollment.purge_expired_unlinked_review(uuid)
 from public,anon,authenticated,service_role,supabase_auth_admin;
revoke all on function stepwise_auth.tutor_eligibility_current(uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
-- No privilege expansion, no change to the deny-all hook or closed switches.
do $$ begin
 if exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'enrollment migration requires closed dispatch';end if;
end $$;

-- Phase 2F.4D: closed, owner-only provisioning primitives. No approved
-- methods/operators, Auth creation, routing, credentials, or enrollment enablement.
create table stepwise_enrollment.verification_method (
 method_version text primary key check (method_version ~ '^[a-zA-Z0-9._-]{1,64}$'),
 approved_at timestamptz not null,
 expires_at timestamptz not null,
 enabled boolean not null default false,
 approval_ref uuid not null unique,
 check (isfinite(approved_at) and isfinite(expires_at) and expires_at>approved_at)
);
create table stepwise_enrollment.enrollment_operator (
 user_id uuid primary key references auth.users(id) on delete cascade,
 approved_at timestamptz not null,
 expires_at timestamptz not null,
 enabled boolean not null default false,
 check (isfinite(approved_at) and isfinite(expires_at) and expires_at>approved_at)
);
create table stepwise_enrollment.evidence_claim (
 evidence_ref uuid primary key,
 review_id uuid not null references stepwise_enrollment.reviewed_evidence(review_id) on delete cascade,
 purpose text not null check (purpose in ('age','guardian')),
 unique(review_id,purpose)
);
create table stepwise_enrollment.provisioning_intent (
 review_id uuid primary key references stepwise_enrollment.reviewed_evidence(review_id) on delete cascade,
 request_id uuid not null unique,
 target_account_id uuid not null unique,
 operator_id uuid not null,
 method_version text not null references stepwise_enrollment.verification_method(method_version),
 proof_commitment bytea,
 issued_at timestamptz not null,
 expires_at timestamptz not null,
 finalized_at timestamptz,
 check (isfinite(issued_at) and isfinite(expires_at) and expires_at>issued_at and expires_at<=issued_at+interval '15 minutes'),
 check ((finalized_at is null and proof_commitment is not null and octet_length(proof_commitment)=32) or
 (finalized_at is not null and isfinite(finalized_at) and finalized_at>=issued_at and finalized_at<expires_at and proof_commitment is null))
);
create index provisioning_intent_method_idx on stepwise_enrollment.provisioning_intent(method_version);
alter table stepwise_enrollment.verification_method enable row level security;
alter table stepwise_enrollment.enrollment_operator enable row level security;
alter table stepwise_enrollment.evidence_claim enable row level security;
alter table stepwise_enrollment.provisioning_intent enable row level security;
revoke all on table stepwise_enrollment.verification_method,stepwise_enrollment.enrollment_operator,stepwise_enrollment.evidence_claim,stepwise_enrollment.provisioning_intent from public,anon,authenticated,service_role,supabase_auth_admin;

-- Claims must be from a verified server-side Auth boundary, never client JSON.
-- No authenticated or service-role RPC is granted; the future adapter is not enabled.
create function stepwise_enrollment.operator_session_current(p_operator uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select coalesce(p_operator=auth.uid() and auth.jwt()->>'aal'='aal2' and stepwise_auth.active_account_session()
 and exists(select 1 from stepwise_enrollment.enrollment_operator o where o.user_id=p_operator and o.enabled
 and o.approved_at<=clock_timestamp() and o.expires_at>clock_timestamp()),false)
$$;
-- Domain-separated commitment to independent verifier proof, exact subject,
-- target account and operation. Adapter hashes a random 256-bit proof secret
-- before submitting; no plaintext secret or identity document is stored.
create function stepwise_enrollment.proof_commitment(p_review uuid,p_subject uuid,p_target uuid,p_request uuid,p_proof_digest bytea)
returns bytea language sql immutable strict security invoker set search_path='' as $$
 select sha256(convert_to('stepwise-provision-v1|'||p_review::text||'|'||p_subject::text||'|'||p_target::text||'|'||p_request::text||'|'||encode(p_proof_digest,'hex'),'UTF8'))
$$;
-- Owner-only, trusted verified operator session. Review and intent share the
-- row lock with issue/consume/withdraw. No external call while holding locks.
create function stepwise_enrollment.prepare_provisioning(p_review uuid,p_subject uuid,p_target uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea,p_expires timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; i stepwise_enrollment.provisioning_intent%rowtype; ts timestamptz; commitment bytea; actor uuid:=auth.uid();
begin
 if p_review is null or p_subject is null or p_target is null or p_request is null or p_invite_digest is null or p_proof_digest is null or octet_length(p_invite_digest)<>32 or octet_length(p_proof_digest)<>32 or p_invite_digest=p_proof_digest or p_expires is null or p_target=actor then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.subject_ref<>p_subject or r.reviewer_ref is distinct from actor or r.revoked_at is not null then return false;end if;
 perform 1 from stepwise_enrollment.verification_method where method_version=r.method_version and enabled and approved_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found then return false;end if;
 perform 1 from stepwise_enrollment.enrollment_operator where user_id=actor for share;
 if not found or not stepwise_enrollment.operator_session_current(actor) then return false;end if;
 ts:=clock_timestamp();
 if r.reviewed_at>ts or r.expires_at<=ts or not isfinite(p_expires) or p_expires<=ts or p_expires>least(r.expires_at,ts+interval '15 minutes') then return false;end if;
 commitment:=stepwise_enrollment.proof_commitment(p_review,p_subject,p_target,p_request,p_proof_digest);
 select * into i from stepwise_enrollment.provisioning_intent where review_id=p_review;
 if found then
  return i.finalized_at is null and i.request_id=p_request and i.target_account_id=p_target and i.operator_id=actor
   and i.proof_commitment=commitment and i.expires_at=p_expires
   and exists(select from stepwise_enrollment.invitation v where v.review_id=p_review and v.token_digest=p_invite_digest and v.consumed_at is null);
 end if;
 begin
  insert into stepwise_enrollment.evidence_claim values(r.age_evidence_ref,r.review_id,'age');
  if r.guardian_evidence_ref is not null then insert into stepwise_enrollment.evidence_claim values(r.guardian_evidence_ref,r.review_id,'guardian');end if;
  if not stepwise_enrollment.issue_invitation(p_review,p_subject,p_target,p_invite_digest,actor,p_expires) then raise unique_violation;end if;
  insert into stepwise_enrollment.provisioning_intent values(p_review,p_request,p_target,actor,r.method_version,commitment,ts,p_expires,null);
 exception when unique_violation then return false;end;
 return true;
end $$;
-- Completion requires the target's live verified account session AND both
-- independent secret digests. Retry returns success only for the same request,
-- account and a still-current eligibility. No Auth creation or invite delivery.
create function stepwise_enrollment.finalize_provisioning(p_review uuid,p_subject uuid,p_request uuid,p_invite_digest bytea,p_proof_digest bytea)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; i stepwise_enrollment.provisioning_intent%rowtype; ts timestamptz; actor uuid:=auth.uid();
begin
 if actor is null or p_review is null or p_subject is null or p_request is null or p_invite_digest is null or p_proof_digest is null or octet_length(p_invite_digest)<>32 or octet_length(p_proof_digest)<>32 or not stepwise_auth.active_account_session() then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found or r.subject_ref<>p_subject or r.revoked_at is not null then return false;end if;
 select * into i from stepwise_enrollment.provisioning_intent where review_id=p_review for update;
 if not found or i.request_id<>p_request or i.target_account_id<>actor then return false;end if;
 if i.finalized_at is not null then return stepwise_auth.tutor_eligibility_current(actor);end if;
 perform 1 from stepwise_enrollment.verification_method where method_version=i.method_version and enabled and approved_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found then return false;end if;
 perform 1 from stepwise_enrollment.enrollment_operator where user_id=i.operator_id and enabled and approved_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found then return false;end if;
 -- Lock target before writing eligibility; prevents deletion during completion.
 perform 1 from auth.users where id=actor for key share;
 if not found or not stepwise_auth.active_account_session() then return false;end if;
 ts:=clock_timestamp();
 if i.issued_at>ts or i.expires_at<=ts or r.expires_at<=ts or r.method_version<>i.method_version
 or r.reviewer_ref<>i.operator_id or i.proof_commitment is distinct from stepwise_enrollment.proof_commitment(p_review,p_subject,actor,p_request,p_proof_digest) then return false;end if;
 if exists(select from stepwise_auth.tutor_eligibility where user_id=actor or evidence_ref=p_review) then return false;end if;
 begin
  if not stepwise_enrollment.consume_invitation(p_review,p_subject,actor,p_invite_digest) then return false;end if;
  insert into stepwise_auth.tutor_eligibility(user_id,age_band,policy_version,evidence_ref,learner_notice_accepted_at,guardian_confirmed_at,reviewed_at,expires_at)
  values(actor,r.age_band,'pilot-eligibility-v1',r.review_id,r.learner_notice_at,r.guardian_verified_at,r.reviewed_at,r.expires_at);
  update stepwise_enrollment.provisioning_intent set finalized_at=clock_timestamp(),proof_commitment=null where review_id=p_review;
 exception when unique_violation or check_violation or foreign_key_violation then return false;end;
 return true;
end $$;
-- A learner may withdraw only their own bound consent. A verified AAL2
-- operator may withdraw their own reviewed case. Existing revocation locks
-- serialize with finalize; owner break-glass remains private.
create function stepwise_enrollment.withdraw_provisioning(p_review uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r stepwise_enrollment.reviewed_evidence%rowtype; actor uuid:=auth.uid();
begin
 if actor is null or p_review is null or not stepwise_auth.active_account_session() then return false;end if;
 select * into r from stepwise_enrollment.reviewed_evidence where review_id=p_review for update;
 if not found then return false;end if;
 if not (exists(select from stepwise_enrollment.provisioning_intent where review_id=p_review and target_account_id=actor)
 or (r.reviewer_ref=actor and stepwise_enrollment.operator_session_current(actor))) then return false;end if;
 return stepwise_enrollment.revoke_review(p_review,actor);
end $$;
-- New all-of check prevents legacy/manual row or consumed invitation alone
-- from granting eligibility. No method or operator is seeded on hosted staging.
create or replace function stepwise_auth.tutor_eligibility_current(p_user_id uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
 select exists(select 1 from stepwise_auth.tutor_eligibility e join auth.users u on u.id=e.user_id
 join stepwise_enrollment.reviewed_evidence r on r.review_id=e.evidence_ref
 join stepwise_enrollment.invitation i on i.review_id=r.review_id and i.target_account_id=e.user_id
 join stepwise_enrollment.provisioning_intent p on p.review_id=r.review_id and p.target_account_id=e.user_id
 join stepwise_enrollment.verification_method m on m.method_version=p.method_version and m.method_version=r.method_version
 join stepwise_enrollment.evidence_claim a on a.review_id=r.review_id and a.purpose='age' and a.evidence_ref=r.age_evidence_ref
 where e.user_id=p_user_id and e.policy_version='pilot-eligibility-v1' and r.policy_version='pilot-enrollment-v1'
 and r.age_band=e.age_band and r.learner_notice_at=e.learner_notice_accepted_at
 and r.guardian_verified_at is not distinct from e.guardian_confirmed_at and r.reviewed_at=e.reviewed_at and e.expires_at<=r.expires_at
 and (r.age_band='18_plus' or exists(select from stepwise_enrollment.evidence_claim g where g.review_id=r.review_id and g.purpose='guardian' and g.evidence_ref=r.guardian_evidence_ref))
 and p.finalized_at is not null and p.finalized_at<=clock_timestamp() and i.consumed_at is not null and i.consumed_at<=clock_timestamp()
 and p.operator_id=r.reviewer_ref and m.enabled and m.approved_at<=clock_timestamp() and m.expires_at>clock_timestamp()
 and r.revoked_at is null and e.revoked_at is null and e.reviewed_at<=clock_timestamp() and e.expires_at>clock_timestamp()
 and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()))
$$;
revoke all on function stepwise_enrollment.operator_session_current(uuid),stepwise_enrollment.proof_commitment(uuid,uuid,uuid,uuid,bytea),
stepwise_enrollment.prepare_provisioning(uuid,uuid,uuid,uuid,bytea,bytea,timestamptz),
stepwise_enrollment.finalize_provisioning(uuid,uuid,uuid,bytea,bytea),stepwise_enrollment.withdraw_provisioning(uuid),
stepwise_auth.tutor_eligibility_current(uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
-- Intentionally no automatic renewal/reopen or data collection.
do $$ begin
 if exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled) then raise exception 'closed dispatch required';end if;
end $$;

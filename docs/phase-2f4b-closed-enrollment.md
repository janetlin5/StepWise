# Phase 2F.4B — closed age-aware enrollment foundation

## Decision and scope

The public demo stays zero-token and account-free. Live AI, public signup, anonymous Auth, and actual pilot enrollment remain closed. The approved future pilot is individual direct-to-consumer accounts aged 13–17 and 18+. Under-13 students can use prepared practice; personalized AI for that group requires separate child-specific review. The current phase is not age verification and does not claim privacy-law compliance.

## Controls

- Staging project reference: `qupjydslpcwzxherpvbf` (StepWise-Staging), never the separate production project. Native Auth: Allow new users to sign up **off**, anonymous sign-ins **off**, manual linking **off**, confirm email **on**. Email sign-in remains enabled; Google and Discord are disabled. Keep these native restrictions even after a future invitation-only workflow is designed.
- Supabase Before User Created Postgres hook `pg-functions://postgres/stepwise_enrollment/reject_unapproved_signup`: intentionally rejects every payload (including null, forged age/guardian or OAuth claims, attempted invitation). It reads no identity data, writes no rows, has no security-definer authority, and is executable only by the Auth role and owner. Preserves existing account data; no operational bypass. Managed hook configuration is separate from SQL migration and must be confirmed in the staging Auth Hooks dashboard.
- Login page supports existing-account email/password login only; no browser signup, implicit OTP signup, OAuth initiation, identity linking, or profile initialization. Removing the prior login-side browser profile upserts eliminates an unnecessary attempted write to server-owned learning profiles. Public landing invites sample practice or sign-in, not signup.
- Existing server-enforced, expiring tutor eligibility remains required before any AI dispatch, independently of authentication. Both hosted paid switches remain disabled; no real students or new infrastructure.

## Future invitation-only design (not activated)

1. Approve initial launch jurisdictions and data handling requirements with a qualified reviewer. Choose a proportionate, independently reviewed age-assurance and guardian verification process. No collection of birthdates, IDs, images or guardian details just to reserve a place.
2. Prior to creating the Auth user, an authorized operator verifies the applicant's age band and required authorization, and records only a versioned opaque evidence reference with expiry and revocation. Do not use browser metadata or verified email as age evidence.
3. Design an identity-bound, short-lived, one-time invite provisioned by a trusted server/admin boundary. Never reopen public signup. Verify native invite semantics and hook behavior, including admin creation, email ownership, and OAuth linking. An email-only allowlist is insufficient: it may permit preclaim or unauthorized identity association. Use reviewed proof binding and atomic consumption; require independently verified consent for the minor path before account creation.
4. Bind approved evidence to the resulting account ID and existing eligibility row, then revoke on withdrawal/expiration. Avoid orphan accounts, inconsistent approval state or cross-account reuse; define exact transactional/recovery semantics before issuance.
5. No real student enrollment, invite email, public OAuth, or enabling live AI until the guardian management, operational review, provider/privacy and independent verification gates pass. Do not replace the current reject-all hook with a permissive hook simply to test account creation.

## Verification and operations

- Both clean reconstructed databases run the eligibility and enrollment regressions, then compare the resulting schemas including `stepwise_enrollment`.
- App tests enforce no client account-creation APIs, sign-in rejection on missing/anonymous sessions and no browser profile writes. Guest practice remains available without authentication.
- Record hosted native toggle states and hook configuration separately, since database migration history does not restore Auth control-plane settings. Verify direct email/anonymous/OTP/OAuth signup denial with synthetic test attempts in a later approved end-to-end window; never send actual signup or invite emails just to demonstrate the gate.
- Refresh encrypted staging backup and independently restore the current schema after this phase. Recreate the Auth hook/toggles separately during recovery and verify before attaching clients.

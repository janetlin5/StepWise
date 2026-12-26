# StepWise release gate

**Current state: staging development only. No production merge, promotion or database migration.**

## Verified staging foundation
- Nine version-controlled migrations; compare the independently reconstructed post-1A baseline with historical replay through both usage lifecycle migrations. The pre-1A baseline is inferred; production schema equivalence has not been established.
- Run ownership, constraints, rollback-only atomic lifecycle regression and real independent-connection budget/idempotency tests in both disposable databases.
- All AI provider calls must enter through the server-side atomic meter; Preview rejects paid AI and uses only staging credentials. Verify new Preview health (including the real RPC rejection probe) and content-security policy before any staging flow test.
- Browser clients may read only their own learning profile; no browser database writes or shared account profile local cache.

## Phase 1B.4A dispatch release gate
- New dispatch gate starts disabled; explicitly approve exact pricing-policy JSON SHA-256, version, model rates and provider project-enforced limits, budget amounts, and guest opt-in before any live calls. No rollback to an unguarded app with provider keys active. Verify both master and guest flags and all per-call regression tests.
- Reconciliation/expiry, privacy and provider-side configuration remain explicit release prerequisites. See docs/phase-1b4a-dispatch-governance.md.

## Phase 1B.4B recovery release gate
- Provider receipts are mandatory for new dispatched requests; verify receipt totals against settlement and rehearse owner-only recovery, evidence entry, and repeated recovery. Unmeasured or legacy claims stay held. No scheduled recovery or external invoice ingestion enabled. See docs/phase-1b4b-receipt-recovery.md.

## Required before production or paid activation
- Confirm target project, approved change window, backup/restore capability, constraints, functions, grants, policies, duplicate normalized assignment questions and orphan/cross-owner counts. Preserve existing records; resolve conflicts explicitly. Do not silently delete.
- Approve pricing policy version and exact model identities/rates/context ceilings, secret HMAC key rotation/retention, UTC global budget, user-level anti-abuse and per-user limits. No budget seeded by migrations. Validate provider-side spend safeguards; estimated admission plus actual settlement is not an absolute guarantee against in-flight overage.
- Test every paid request path (including multi-call, streaming, disconnects and provider timeouts) against mocks then with explicit authorized staging spend. No paid anonymous AI until a server-backed demo/abuse design is tested.
- Operationalize reserved-request expiry, uncertain/processing reconciliation, provider invoice comparison, model-level cost audit trail and account deletion with in-flight requests. Never blindly release a claimed request or retry an uncertain provider call. A completed/settled user can be deleted; unresolved ledger holds require reconciliation first.
- Review historical profile provenance and stale/concurrent profile updates; document student data retention, account deletion, privacy and applicable student/child safety requirements before launch.
- Investigate foreign-key index advisories using representative query/deletion plans; do not remove unused indexes solely because staging has low traffic.
- Require successful CI, TypeScript, all regressions and dependency audit at high/critical severity. Triage remaining lower-severity advisories and document acceptance/remediation. Enforce branch protection and independent approval before production merge. A green build alone is not authorization.
- Verify deployment protections, scope of all credentials and no production fallback. Keep preview provider credentials absent and paid AI disabled. Never test a production URL as a preview.

## Recovery
Stop rollout on failed migration or regression. Preserve data and logs, revert application release only if compatible, and prefer reviewed forward fixes. Restore from a verified backup only with explicit approval and a recovery plan accounting for newer writes. Do not drop populated columns as automated rollback.

## Dependency review
Framework/security upgrades must be staged independently; pin the reviewed Next.js and aligned ESLint configuration. Review transitive overrides at each dependency update and remove when upstream constraints are safely resolved. Do not use forced audit downgrades or unreviewed major upgrades. Production remains the old deployment until an explicitly authorized release; prioritize a separate production dependency security patch if the deployed lockfile is affected.

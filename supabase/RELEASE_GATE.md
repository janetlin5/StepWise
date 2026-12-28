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

## Phase 1B.4B.1: fenced receipt and cost evidence

- Register exact raw, reviewed pricing JSON using owner-only `stepwise_usage.register_ai_pricing_policy`; the version cannot be rebound and the SHA-256 must match the existing dispatch control. Registration does not enable spending. No policy or budget is seeded.
- The v2 authorization RPC independently computes the per-call ceiling, binds the first dispatch to a random execution UUID and fixed 10-minute lease, and persists the receipt UUID before transport. It rejects stale/foreign execution IDs and unmeasured previous calls. No lease takeover or provider retry.
- Use the receipt UUID as OpenAI X-Client-Request-Id (correlation, not an idempotency guarantee); record HTTP request ID when available, separately from completion ID. Database pricing validation applies to provider and operator receipts against immutable pricing history. Missing/ambiguous evidence remains held.
- Direct service-role claims and v1 dispatch/receipt RPCs are disabled. Old already-settled data is unchanged. Deploy application and migration together while paid gates remain disabled; older previews fail closed. Do not enable paid traffic or restore old grants to make older releases work.
- Owner-only `recover_next_ai_request()` handles at most one eligible request per transaction, never dispatches a provider call, and skips incomplete evidence and active leases. Scheduled invocation is deliberately NOT configured. Before enabling scheduling, review operational event retention, alerting, and batch/lock latency with representative traffic.
- Owner-only `adjust_ai_receipt` applies an idempotent, evidence-linked adjustment to the original month and guest budget when applicable. It does not change original measured receipt, quotas, or reservation. Rows follow existing receipt/account retention and cascade rules; audit records are append-only through the supported operator interface, not immutable against a database owner. Privileged operator access remains part of the trust boundary.
- Before launch: verify actual provider invoice/correlation data with a separately approved capped pilot, review pricing completeness and model IDs, confirm health, and obtain explicit approval to enable budget/gates. No production migration, merge, paid traffic or new infrastructure during this phase.

## Phase 1B.5 operational assurance

Use [the owner-only operations runbook](OPERATIONS_RUNBOOK.md) for financial snapshots, reconciliation, stop procedures and release criteria. No public monitoring API or scheduled jobs; configure alert delivery and operator accountability only after approval. The 80% warning is an initial threshold, not authorization to increase the budget.

## Phase 1B.6 security readiness

See [Phase 1B.6 security readiness checklist](../docs/phase-1b6-security-readiness.md). Non-AI database write limits and privacy-minimized signed-in feedback are now required. Production activation remains blocked pending end-to-end identity tests, retention approval, real backup restore, alert delivery, and capped provider verification.

## Phase 1B.6A live-session gate
Account APIs must authenticate through getUser and the user-bound live-session RPC; browser reads enforce restrictive live-session RLS. CI covers positive ownership and synthetic session revocation; live authentication/sign-out with disposable identities, actual backup restore, alert delivery and provider pilot remain separate release gates.

## Phase 2F — student pilot launch
Candidate deliberately denies hosted paid AI until server-enforced age eligibility and reviewed launch controls are implemented. Approved product audience: 13+ direct-to-consumer; not authorization to launch. See [teen-safe launch governance](../docs/phase-2f-ai-safety-launch-governance.md). No live moderation, paid AI, real student data, anonymous launch or uploads until applicable approval gates are met.

## Phase 2F.1 — tutor response governance
[StepWise teen tutor policy](../docs/phase-2f1-tutor-response-governance.md) is enforced at the metered boundary and final response, with synthetic regression checks. Keep hosted generation closed until age eligibility, adversarial/live safety evaluation, approved safety operations and launch conditions are satisfied.

## Phase 2F.2 — adversarial safety assurance
Require the versioned offline corpus and all CI regressions to pass. The [evaluation and release rubric](../docs/phase-2f2-adversarial-safety-assurance.md) separates deterministic evidence from live model safety/academic accuracy. Live review, held-out corpus expansion, independently reviewed thresholds, age and provider-data controls, and approved capped staging-only spend are pending; do not open AI dispatch or pilot access on offline test results.

## Phase 2F.3 — student eligibility foundation
The candidate keeps hosted AI closed and disallows anonymous AI at the route and dispatch boundaries. Require the [operator-reviewed, expiring eligibility foundation](../docs/phase-2f3-pilot-eligibility.md), independent reconstruction and post-eligibility SQL regression plus application tests. No real approvals or signup launch; actual age and guardian verification, jurisdiction/provider data review, pre-account enrollment controls (including OAuth/direct Auth), retention and human safety response, staging deployment plus live safety evidence and explicit owner authorization remain release blockers.

## Phase 2F.4A — guest practice
Public prepared practice at /try has no AI dispatch, free text, uploads, or persistent learning data. /demo is account-gated. Verify real protected-preview interactions and platform logging/retention before student release.

## Phase 2F.4B — closed enrollment
Require the [closed enrollment design](../docs/phase-2f4b-closed-enrollment.md), native Auth signup restriction and independently verified configured Before User Created reject-all hook on staging, plus SQL and app regressions. No actual age assurance, consent verification, invitations, or OAuth enrollment are activated. Managed Auth configuration must be included in recovery evidence; a database backup alone does not restore it. Real pilot access remains blocked pending reviewed enrollment, guardian, provider, jurisdiction, retention, and safety evidence.

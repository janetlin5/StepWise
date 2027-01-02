# Phase 1B.1 — secure usage database foundation

Staging only: project `qupjydslpcwzxherpvbf`. This migration is additive and does not change existing application tables. No production changes, automatic deployment, paid infrastructure, or approved dollar budget are part of this phase.

## Data model and trust boundary

- `stepwise_usage` is a dedicated private schema. Do not add it to exposed Data API schemas. RLS is enabled without client policies; PUBLIC, anon and authenticated have no schema/table grants. The service role has only schema usage and SELECT until Phase 1B.2. No exposed RPC or privileged function is created.
- `entitlements` holds immutable-by-service versioned plans. Version 1 matches existing product limits (free 20 daily AI messages, 5 daily image analyses, 10 monthly practice generations; pro request limits null). A null limit is not an unlimited cost authorization.
- `usage_counters` has one row per user, feature and UTC window. The key excludes plan/version intentionally so a plan change cannot reset consumption. Counters track outstanding reservations and consumed requests.
- `budget_windows` tracks reserved and spent USD microdollars globally per UTC calendar month. No budget is seeded; an owner-approved limit must be provisioned before admission can be enabled. Actual cost can exceed estimates and must still be recorded.
- `usage_events` is a request ledger. User + feature + request UUID is unique, independent of window; a 32-byte server-generated keyed fingerprint will distinguish same-request replay from conflicting reuse. No prompts, answers, images, IPs, or arbitrary payloads are stored. Cost/token fields are nonnegative; status and timestamps constrain row shape. Deleting an account cascades user-attributable rows; aggregate spend is retained.
- Existing code still uses `public.usage_events` with check-then-insert. Do not expose a compatibility table or wire it to this foundation, because it could turn an empty count into bypassed quota. The new schema deliberately cannot be written by current app code.

## Next phase contract (not implemented here)

Implement server-only atomic reservation, claim, completion, release and uncertain reconciliation RPCs with explicit privilege and search-path controls; authenticate user server-side, derive plan and policy server-side, use keyed fingerprints, serialize idempotent admission with counters and global budget in a consistent lock order, and reject conflicting replays. Reserve before provider call, never keep locks through provider calls, never blindly retry or restore quota when provider outcome is uncertain. Check both consumed + reserved against entitlement and spent + reserved against approved budget; record actual overage instead of rejecting settlement. State shapes alone do not enforce transition ordering or counter/ledger reconciliation. Handle account deletion with in-flight requests, anonymous abuse, retention for idempotency and aggregate cost reconciliation in subsequent phases. No production release or real provider calls until these controls and full staging tests pass.

## Verification

CI exercises schema replay from the inferred pre-1A baseline and applies this migration to the independently reconstructed post-1A baseline. Both paths run rollback-only usage regression, existing ownership tests and assignment concurrency tests. This is a shared migration for the new objects, not an independently captured post-1B.1 schema snapshot. Managed staging also runs the rollback-only SQL regression; local CI auth is simulated rather than managed Supabase Auth.

## Preview isolation (release blocker)

Vercel project StepWise has shared Preview/Production targets for NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY; service-role key is separately scoped but its project binding is not verified. OPENAI_API_KEY is also shared. Before any preview app test, provision the staging URL and corresponding public and secret key exclusively in Preview, confirm no branch overrides or production fallback, use a staging-only provider key or disable paid AI calls, redeploy preview, and verify target identity without exposing credentials. Add runtime/build fail-closed checks before enabling live test traffic. No Vercel settings were changed in Phase 1B.1.

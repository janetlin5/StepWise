# Phase 1B.4A — AI dispatch governance (staging only)

## Scope and guarantees
- Default-off database master switch and separate guest switch. No funded budget, approved policy, production change or provider traffic is seeded by the migration.
- The single service-only dispatch RPC atomically checks the gate, approved exact SHA-256 of the pricing JSON plus policy version, request identity/fingerprint, ordinal, cumulative conservative dispatch ceiling, active UTC accounting window and global/guest budget headroom. The first authorization claims the reservation; each subsequent call must obtain a new admission. Replays cannot obtain a second authorization. Existing reservation/settlement RPCs and historical records remain compatible; the old service-only claim API is **not** a dispatch permission for new application code.
- Runtime validates explicit model/response-model IDs, single completion, output ceiling, 5 MB serialized provider payload ceiling, 45-second provider timeout, no automatic retries, and worst-case context/output cost before every call. Measured context/output anomalies block further dispatch and preserve actual measured cost. No paid requests can be made by Preview. Known denial before the first dispatch releases the reservation; known denial after measured calls settles measured usage. Ambiguous authorization or provider failure retains the reservation for reconciliation.
- No database locks held across provider calls. A switch cannot revoke a call already authorized; provider tracking delays and measurement variance can permit overage. Provider-side limit and alert configuration are an independent release gate, not a guarantee of zero overage.

## Operator control (no web admin form)
Only the database owner can update the gate (service role cannot read or mutate the control row). For an authorized target, verify project ref before any change. Disable master and guest flags in the SQL editor with:
```sql
update stepwise_usage.ai_dispatch_control set enabled=false,guest_enabled=false where singleton;
```
This stops new admissions without blocking settlements. Keep provider credentials absent from Preview. For production incidents also revoke/disable the provider key or project traffic as appropriate. Do not roll back to an older app version that does not use the dispatch guard.

Before enabling: review and approve exact model pricing/context ceilings, raw JSON bytes and response models, calculate SHA-256 of the exact environment value (no trailing newline unless present), configure the independent provider-side enforced limit, alerts and model restrictions, approve budget rows, reconcile prior holds, and obtain explicit release approval. Set version and digest as an owner-only reviewed operation; approved hash is not a secret. Gate remains off in staging and no approval digest was seeded. No production or provider settings are modified by this PR.

## Tests
Rollback-only lifecycle tests exercise default-off, guest-off, policy mismatch, replay, ordinal ordering, ceiling, global/guest budget rechecks, kill switch between calls, settlement while closed, and privilege restrictions. Disposable CI uses independent connections for duplicate dispatch. Unit tests simulate provider failures and guard denials; live Preview health checks RPC availability without writes or paid AI.

Phase 1B.4B remains responsible for durable per-provider-call *actual* accounting, reservation expiry, reconciliation and provider invoice comparison. 1B.4C addresses retention, credentials and dependency triage; 1B.4D measures performance and tutoring quality. This step records admission counts/ceilings, not per-call actual cost or response contents.

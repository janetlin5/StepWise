# Phase 1B.5 — Operational assurance runbook
Owner-only SQL, staging first. Do not expose these functions through a public RPC, browser, service-role route, or third-party analytics. Do not schedule execution, activate spending, change production, or merge without approval.

## Observe
Run in the approved project's SQL editor using a trusted database operator identity:
```sql
select stepwise_usage.ai_operations_snapshot();
-- A specific original reservation month (UTC):
select stepwise_usage.ai_operations_snapshot(date '2026-12-01');
select * from stepwise_usage.ai_reconciliation_queue(50);
```
The snapshot is one read-only statement with a consistent statement snapshot. All monetary amounts are **integer micro-USD** (1,000,000 = USD 1). The global scope includes guests; guest is a subset, not an additive amount. No row-level identifiers in the aggregate; queue is restricted to minimal IDs needed for operator recovery. Do not copy queue IDs or provider identifiers into public logs, tickets or chat.
 
- `spent_microusd` includes settled original cost and evidence-backed financial adjustments; `completed_original` and `completed_adjustments` reflect retained events only. Positive `unattributed_spend` can reflect authorized account-data retention/removal; verify independently, never auto-credit it. Negative difference signals retained cost exceeds the budget ledger and must be investigated.
- `pending_reservation` is the amount still held under budget. `pending_measured` is observed receipt cost not yet settled, and `pending_unmeasured_ceiling` is an authorized ceiling, **not actual spend and not a guaranteed provider cost bound**. Don't add these to reserved/spent; they describe overlapping exposure. Unknown or legacy cases may have no ceiling.
- `remaining_microusd` can be negative; do not clamp overruns away. An absent budget is null, not zero. UTC month attribution stays with the original reservation, including later corrections. Prior-month unresolved holds are visible separately.
- Gate status is **current**, even for historical months. Disabled gates and missing budget/policy are expected for the no-spend staging environment, not proof of live readiness.
- `missing_provider_request_ids` is a coverage metric, not conclusive evidence that the call failed. Provider HTTP request and completion IDs differ.
- `receipt_inconsistencies` detects inconsistent counts, amounts or token totals, and `measured_overruns` counts receipts exceeding verified dispatch bounds. Provider reports and invoice data still require independent review.
- A queue candidate is not authorization to change state: recovery re-locks and rechecks eligibility. It never resends a provider request.

## Triage and action

| Signal | Initial priority | Operator response |
| --- | --- | --- |
| Gate enabled without registered policy, receipt inconsistency, reservation mismatch, retained spend exceeds budget | Critical | Stop new paid dispatches; preserve evidence; investigate. |
| Budget overrun or measured receipt overrun | Critical | Stop; compare receipt, policy and provider evidence, then reconcile. |
| Budget exhausted | High | Confirm dispatch is blocked; do not raise budget without approval. |
| Budget at 80% of combined spent/reserved | Warning | Review usage forecast and budget; threshold is an initial conservative assumption, not a billing guarantee. |
| Uncertain usage, stale evidence-required holds | High | Review queue and correlate verified provider evidence; never assume zero charge or retry. |
| Recoverable stale reservation or fully measured request | Routine | Use existing owner-only recovery, one request/transaction. |
| Positive unattributed spend | Review | Check retention and invoice evidence; no automatic accounting modification. |

## Emergency stop
```sql
-- Generate and retain a fresh incident operation UUID; use the same ID only for replay.
select stepwise_usage.stop_paid_ai(gen_random_uuid(), 'budget_anomaly');
select stepwise_usage.ai_operations_snapshot();
```
Disables both global and guest dispatch controls atomically; gate locking orders concurrent dispatch and stop operations. Already-authorized calls may complete; reservations and receipts remain intact. Audit records include bounded reason code, prior states, database session identity and timestamp. Use the organization incident log for named operator attribution where shared database identities are used. The function never re-enables traffic. Re-enabling requires separate approval and existing gate configuration review (budget, immutable policy, reconciliation, preview isolation). Replays do not repeat the stop after an independently authorized re-enable. Perform no real stop drill on enabled production.

## Recovery
Use the queue's actor_id/request_id/guest values to invoke the existing owner-only recovery procedure, or use `stepwise_usage.recover_next_ai_request()` for one eligible candidate. Unknown spend stays held; confirm invoice/receipt evidence before using the existing operator correction flow. Complete financial adjustments with a unique ID and evidence reference; do not overwrite original records.

## Launch requirements and limitations
- All prior CI checks and both migration reconstruction paths must pass; run rollback regression on staging and confirm operational snapshot returns disabled gates and no synthetic rows.
- Before paid pilot: approve exact model rates/budget, verify provider correlation and invoices with a separately capped experiment, exercise stop via staging, assign an operator and incident-response owner, define monitoring cadence and notification channel, review actual observation volume and query plans at realistic scale.
- Reports are on-demand data and detection signals, not continuous alert delivery. No schedule, webhooks, paid service, or production changes are introduced. At launch, configure bounded scheduled evaluation and delivery only after approval; alert on monitoring failures (missing heartbeat) as well as anomalies. Establish thresholds for error-rate and latency based on privacy-minimized request outcome telemetry. This phase does not collect failed pre-reservation requests, HTTP errors or latency; use platform logs separately and avoid logging prompts, student data, tokens/secrets or request bodies.
- Database owner remains a trusted administrator; SQL functions are not tamper-proof against an owner and do not replace external invoice evidence or incident records.

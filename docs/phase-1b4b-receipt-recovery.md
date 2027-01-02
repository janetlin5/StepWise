# Phase 1B.4B — Receipt ledger and recovery (staging only)

## Control design
- Each authorized provider dispatch atomically creates a private receipt tied to its registered or guest event, ordinal, request model, pricing fingerprint, estimated ceiling and authorization timestamp. No prompts, answers, images, IP addresses or secrets are stored.
- Trusted application writes measured actual cost, input/cached/output tokens, response model and optional provider completion identifier before returning provider output. Identical receipt retries are idempotent; conflicting receipts cannot overwrite prior evidence. A provider call is never repeated because a receipt or settlement failed.
- New-style request settlement is rejected unless the count of receipts equals the dispatch count, all are measured, and their totals match the settlement. Previously existing legacy records are unchanged; a claimed legacy request with no receipts is not automatically resolved.
- Owner-only recovery accepts one request, uses existing identity/event/budget locks, waits at least 15 minutes from the most recent recorded activity, releases only reserved requests with zero dispatches/receipts, and completes a claimed request only with every receipt measured. Never silently free a claimed reservation. Terminal retries return replay. Recovery action and receipt source are persisted. Provider response IDs may be unavailable; missing evidence remains held.
- Owner-only evidence entry uses the private `write_ai_receipt` function with source `operator` and an opaque external evidence reference. Confirm actual cost and token allocation against provider evidence; an aggregate invoice alone is insufficient to establish a single call's cost. A documented, explicitly verified no-charge call can have zero measured tokens/cost; the consumed interaction remains conservative.
- Master and guest gates remain disabled and unfunded. No scheduled job, provider traffic or production change added.

## Recovery runbook (authorized target only)
1. Verify project reference, gate and evidence before changing any record. Use owner SQL Editor, not a browser/admin service key. Stop new dispatches using Phase 1B.4A gate if there is an active incident. Never edit timestamps, budgets, receipt totals or event status directly in a live database.
2. Inspect private tables for stale requests, using bounded queries. Example (registered; guest has session_id instead of user_id):
```sql
select id,user_id,request_id,status,dispatch_count,created_at,started_at
from stepwise_usage.usage_events
where status in ('reserved','processing','uncertain')
order by created_at limit 100;
```
Inspect matching `ai_call_receipts` by registered_event_id or anonymous_request_id. Compare authorized ordinals and measured costs with provider usage/invoice evidence. No student content is needed.
3. Call `select stepwise_usage.recover_ai_request(actor_uuid,request_uuid,guest_boolean);` only for the intended request. A fresh request yields not_stale; unresolved or legacy claims yield evidence_required; completed/released returns replay.
4. If a stale receipt lacks measurements, obtain independently attributable provider evidence. Only the owner may call `stepwise_usage.write_ai_receipt(actor_uuid,request_uuid,guest_boolean,event_type,fingerprint,ordinal,actual_microusd,input_tokens,cached_tokens,output_tokens,response_model,provider_response_id,'operator',evidence_ref)`. Never invent evidence or enter zero merely because a request timed out. The helper rejects fresh, conflicting or nonexistent receipts. Wait the recovery grace window after the evidence entry, then repeat step 3.
5. Compare aggregate settled usage and retained holds with provider billing. Escalate differences, uncertain charges and legacy claims; preserve evidence. Automated invoice ingestion is not implemented and no provider billing access was assumed. Retention and account-deletion review follows in 1B.4C.

The 15-minute grace is a conservative initial operational choice, not proof a provider has stopped. The owner must verify external evidence before resolving an unmeasured receipt; no automatic timeout refunds. A periodic operator review is required until a separately approved automation exists. Historical receipts with missing dispatch metadata cannot be fabricated. Do not roll back to a pre-receipt app with provider traffic enabled.

## Regression
Staging tests run inside rollback transactions. CI reconstructs/replays schema, checks receipt privileges, rejects missing/mismatched/conflicting receipts, verifies stale release and measured recovery, holds missing evidence, and races separate connections for receipt and recovery duplicates. Preview probes the new RPC without writing or provider traffic.

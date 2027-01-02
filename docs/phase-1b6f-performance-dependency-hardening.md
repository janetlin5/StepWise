# Phase 1B.6F — Database performance and dependency hardening

Scope: draft PR #3 and staging/preview only. No production changes, data deletion, paid calls, or additional infrastructure.

## Index consolidation
Supabase performance advisor found two identical non-unique partial B-tree indexes on usage_events(created_at) for reserved, processing and uncertain states. Retain usage_events_unsettled_idx; remove usage_recovery_candidates only after catalog equivalence and dependency assertions. The migration uses a short lock timeout, no CASCADE, and changes no rows or privileges. CI checks retained index eligibility for a bounded ordered recovery query (not a live latency benchmark), independent schema parity, restore and concurrency. Recreate the original duplicate definition only if an unexpected rollback is necessary.

## Dependencies
Baseline lock audit: eight findings (four low and four moderate), two underlying advisories. Pin KaTeX 0.18.2 and scope overrides to rehype-katex and micromark-extension-math, which otherwise require the affected 0.16 range. Pin Terser 5.51.3 within the existing node-minify chain. No forced framework downgrades. Regression tests cover resolved versions, math rendering, default untrusted links and inherited trust options. Audit gate now includes low severity. Revisit scoped overrides when upstream declares compatible patched versions; a future advisory should be triaged, not silently suppressed.

Advisories: https://github.com/advisories/GHSA-238p-pmpm-9mq7 and https://github.com/advisories/GHSA-6jpm-p5cq-9q44.

## Deferred findings
Unindexed foreign keys and unused indexes are informational pending representative query and delete plans; do not add/drop indiscriminately. RLS-enabled private tables without policies intentionally deny client access; no policy changes. No measured production performance savings claimed.

## Staging registration
Applied migration `20261226214323_stepwise_1b6f_index_consolidation` after successful independent CI and preview build of `65ed7fba`. Readback: duplicate absent, original and active-dispatch unique indexes valid, auth/usage/receipt row counts unchanged (zero). Duplicate-index advisor warning cleared. GitHub Actions candidate runs 52011913242 and 52011919301 passed (133 application tests, independent database regression and restore).

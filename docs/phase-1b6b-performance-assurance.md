# Phase 1B.6B — bounded performance and abuse-resilience assurance

## Scope
Draft PR #3, disposable PostgreSQL 17 CI service only for workload writes. Read-only staging catalog review. No production, paid AI, load testing of hosted services, new infrastructure, merge, or live student data.

## Phase 1B.6A closure evidence
- [Two-account real protected Vercel API verification](https://github.com/janetlin5/StepWise/actions/runs/51991164273): 17 checks passed. Owner list/detail, foreign/unknown equivalence, atomic status writes, cross-origin denial, JWT tamper and revocation, and refresh rejection were tested with real staging sessions and then logged out.
- [Independent synthetic PostgreSQL archive drill](https://github.com/janetlin5/StepWise/actions/runs/51989521145): schema, grants, data, sequences and restored functional boundaries matched. Not a hosted Supabase backup/restore.
- Staging read-only daily exception monitoring is active via ChatGPT; not a real-time or independent heartbeat monitor.
- Staging account/session/owned records cleanup independently verified; temporary GitHub secrets removed (dashboard evidence), preview share links restricted by operator confirmation. Global daily counters have no user identity and remain intact. Future live credentialed tests need new disposable identities and secrets.
- Actual hosted backup recovery, retention/privacy policy, approval/identity verification for account deletion UX, provider billing pilot, production alerting and production release remain gated.

## Test design
Create a fresh CI-only database cloned from the independently checked hardened schema. Seed 124 synthetic accounts, 992 assignments, 1,984 assignment problems, 992 pairs of sessions and 15,872 synthetic conversation messages. Analyze database statistics. Validate user-bound RLS and revocation over the dataset. Capture actual execution plans with buffers for account-scoped reads used by assignment and conversation routes; check expected bounded result counts and appropriate indexes without forcing planner settings. Times and buffer counts are evidence, not production SLA or cross-run timing assertions.

Then submit 16 independent service-role database connections against the final eight slots under the real global 1,000 assignment write cap. Require exactly eight successful commits and eight expected capacity denials, matching final record count and both counter levels. Timeouts/deadlocks/unexpected SQL errors fail the test, rather than be counted as quota denials. No forced counter reset or artificial quota manipulation. The fixture database is isolated from other regression cases and is destroyed by the CI service lifecycle. No database or fixture artifacts are uploaded.

## Limits and next decision
This tests database contention, index use and tenant controls at a modest synthetic scale; it is not an HTTP/RPS stress test, hosted performance estimate, or protection against distributed unauthenticated compute floods. A single capped global counter row can become a bottleneck at higher concurrency. Do not change indexes, partition counters or introduce external state without comparative evidence. Later assess aggregate request rate ceilings and protected-edge controls, student account/data lifecycle (with approved retention and identity procedures), and actual restore assurance before production. The paid provider pilot requires explicit budget and approval.

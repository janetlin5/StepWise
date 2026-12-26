# Operational readiness — Phase 2A (staging assurance and launch gates)

Status: staging verification only; production release is NOT approved. This document supersedes historical open/closed descriptions in earlier phase notes where evidence below is newer. No paid infrastructure, provider request, production mutation, deployment promotion, secret, or student data is created by this increment.

## Evidence and scope (2026-12-26)
- PR #3 draft branch `codex/schema-integrity-1a`, foundation commit `ff090600d50eacc608b643ff40a2d394ae882e96`. Final push/PR workflows 52013999381 / 52014005518: 133 app tests, zero known npm audit findings, independent historical replay, disposable archive restore, unit/DB races, restricted table access, scaled account deletion and FK benchmarks passed.
- Live two-account HTTP/revocation evidence: run 51991164273 (17 checks, prior commit). Accounts and temporary GitHub credentials retired. This is historical, NOT a live rerun against the latest release candidate; repeat with approved temporary staging accounts before release.
- Staging ref `qupjydslpcwzxherpvbf`, confirmed owner snapshot current UTC month: both AI gates off, zero usage/receipts/backlog and no financial exceptions; budget missing while disabled is expected. Security advisor has intentional restricted RLS INFO findings only. No data rows written for this check.
- Vercel project StepWise, active firewall v1: Preview AND /api/ prefix, 300 IP requests/60s, exceeded action log. SSO protection enabled (all except custom domains). Do not infer old links revoked from SSO alone; verify protected deployment and temporary link revocation before launch. No config changes or public flood. Rate observation is not enforcement, not a global spend ceiling.
- Supabase organization plan Free; Vercel team Hobby verified via account metadata. Free Supabase lacks automatic backups; the CI restore is independent synthetic recovery, not a hosted backup. Vercel Hobby is personal/non-commercial only; confirm eligibility and approve appropriate hosting before any commercial launch. Neither service is upgraded here.
- Earlier docs describe a daily ChatGPT staging review. Delivery history, continuous monitoring and independent heartbeat are not verified here.

## Run the read-only owner assessment
1. Independently verify the target dashboard is StepWise-Staging and project ref above. Do not run against production. Use the owner SQL editor or authorized owner connector, never browser/service-role credentials.
2. Execute `select stepwise_usage.ai_operations_snapshot() as snapshot;` (single statement snapshot; UTC current month). Extract the inner JSON object only; do not copy the full reconciliation queue or identities.
3. Pipe the aggregate object to `node ops/assess-staging-snapshot.mjs` on a trusted local system. Exit 0 clear, 1 warning, 2 critical (including stale, wrong month, incomplete, malformed input). It emits only fixed codes, does not access network, write data, call AI, or auto-remediate. Staging gate enabled is always critical. It cannot prove the source project from the JSON; independently verify project identity each time. Do not use it as a production enablement decision.
4. Record UTC observation, commit, environment, status and enumerated codes only. Do not save tokens, receipt/request IDs, student text, prompts, account IDs, raw IPs or provider payloads. Clear means the supplied snapshot has no flagged exceptions, not launch approval.
5. Review global and guest scopes separately (guest included in global; never sum them). A fresh snapshot should be assessed within 15 minutes. The snapshot age check is not an independent alert heartbeat.

## Thresholds / provisional operator response objectives
| Condition | Priority | Response |
|---|---|---|
| Any paid or guest gate on in staging, missing gate, enabled without registered policy | Critical | Verify target, keep/restore gates off using audited owner stop if authorized; investigate unexpected settings. |
| Budget overrun, reservation mismatch, receipt inconsistency, measured overrun, retained spend exceeds budget, stale evidence required, legacy unreceipted hold | Critical | Stop new paid admissions in authorized affected environment; preserve holds and evidence, reconcile independently. Never release ambiguous holds solely due to age. |
| Snapshot unavailable, invalid, wrong UTC month, more than 15 minutes old | Critical control verification failure | Repeat owner read after checking environment and service status; do not infer healthy from missing data. |
| Budget utilization >=80% (reserved + spent), exhausted, unattributed spend, uncertain usage, recoverable stale work, prior-month pending, missing/legacy receipt metadata | Warning | Review same business day, distinguish expected disabled-budget state, check invoice/receipts; no automatic financial adjustments. |
| Runtime request-admission milestone >=100 per instance/window, repeated milestones or sustained 429s | Investigation | Review Preview runtime logs and firewall observations; distinguish school NAT and ordinary retries. |
| Tenant isolation or sensitive-data exposure, credential compromise | Critical incident | Contain affected routes/access and credentials; preserve minimized evidence; review exposure, notification duties and recovery with owner/legal. |
Critical target: acknowledge within 15 minutes during supervised pilot hours, immediately investigate and contain; warning target same business day. These are proposed objectives, not a staffed 24/7 SLA. Outside supervised hours, paid AI stays off until independent alert delivery and coverage are validated.

## Incident and recovery runbook
- Identify environment, commit/deployment, UTC time, severity, affected control. Use a unique incident identifier; avoid student identifiers or screenshotting secrets.
- Contain authorized staging only. Existing audited owner function `stepwise_usage.stop_paid_ai(p_id uuid,p_reason text)` stops both gates and does not interrupt already-authorized calls; use a new incident UUID, and approved enumerated reason. Do not execute stop against production without authorization except as covered by a separately approved production incident plan. Never blindly retry with a new UUID; inspect prior result. Control log is append-only and inaccessible to browser/service role.
- Review owner-only aggregate snapshot and bounded reconciliation queue (case identifiers only as needed by operator). Preserve uncertain holds, compare durable receipts and provider billing evidence; require explicit operator approval for adjustments. No automatic release or gate reopening.
- Pause release on suspected cross-tenant or cost control failure. Credential compromise requires revoke/rotate affected credentials using provider dashboard and redeploy with verified environment scopes; do not log or paste old/new secrets here.
- Rollback: keep gates disabled; choose only a previously tested, staging-isolated deployment compatible with current schema and admission guards. Do not roll back to an old unguarded build; prefer forward fix. Database restore requires a separate authorized disposable target and integrity checks, never overwrite existing staging/production. A Vercel Ready state is not a database restore or rollback drill.
- Recover only after regression/authorization checks, reconciled holds, root cause addressed, verified alerts, and explicit owner sign-off. Keep gates disabled unless separate provider/budget approval exists.

## Release decision register
| Gate | Evidence now | Remaining acceptance criterion |
|---|---|---|
| Historical migrations, constrained privileges, dependency audit, CI restore | Passed on foundation | Final release SHA all checks green / review changes. |
| Tenant isolation and live session revocation | Earlier 17 live checks; synthetic final SHA | Repeat protected HTTP tests with two synthetic accounts, logout/revoke, delete accounts and CI secrets; verify preview protection. |
| Real data recovery | Synthetic archive restore passed | Approved encrypted off-site export, independent isolated restoration incl relevant Auth/data/Storage coverage and integrity; define and test RPO/RTO (proposed pilot objectives <=24h RPO, <=4h RTO; not yet demonstrated). Free-plan export requires approved credentials and available CLI/tooling; do not upload student backup to GitHub or chat. |
| Monitoring | Read-only aggregate assessor and provisional thresholds; existing review described earlier | Approve alert channel, independent delivery and missing-heartbeat test, alert ownership/coverage; validate real firewall observation and false-positive review. No external alerts configured by this increment. |
| Financial | Staging off, no budget configured; atomic guard and kill switch tested in CI | Approved model prices/digest, bounded test budget/provider-side limits and alerts, live provider billing reconciliation under explicit approval. No provider calls now. |
| Privacy and student safety | Technical controls / synthetic privacy cascade | Define intended age range and school/direct distribution, data inventory and retention, parental consent/FERPA review where applicable, privacy notices, verified account deletion UX, image/content handling and support/escalation; legal review before collecting real student data. |
| Hosting eligibility | Free/Hobby confirmed | Decide non-commercial staging vs commercial production; resolve Vercel plan eligibility and backup/restore strategy before launch. No upgrade without approval. |
| Deployment rollback | CI / preview ready | Approved safe compatible rollback target and non-production tabletop/drill; do not roll back production. |
| Tutoring experience | Existing app regression | Validate accuracy, accessibility and age-appropriate feedback with synthetic scenarios; supervised pilot only after approvals. |
| Production go/no-go | BLOCKED | Independent reviewer and owner approve all applicable criteria; specific release approval. No merge or production deployment in this phase. |

References: https://csrc.nist.gov/pubs/sp/800/61/r3/final ; https://supabase.com/docs/guides/platform/backups ; https://vercel.com/legal/terms ; https://vercel.com/docs/plans ; https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions ; https://studentprivacy.ed.gov/privacy-and-data-sharing .

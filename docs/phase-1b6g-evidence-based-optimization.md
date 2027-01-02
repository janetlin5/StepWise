# Phase 1B.6G — Evidence-based database optimization

Staging and draft PR #3 only. No data changes, policy changes, paid services, merges, or production changes. Synthetic tests run in disposable CI databases.

## Foreign-key triage (18 findings)

Eight new indexes address twelve findings across eight tables:
- `feedback_events (user_id)`: `feedback_events_user_fk_idx`. Supports account deletion and user-scoped lookups.
- `learning_memories (session_id, user_id)`: `learning_memories_session_owner_idx`. Supports both parent-only and composite owner unlink queries.
- `learning_signals (session_id, user_id)`: `learning_signals_session_owner_idx`. Supports both parent-only and composite owner unlink queries.
- `tutoring_summaries (session_id, user_id)`: `tutoring_summaries_session_owner_idx`. Supports both parent-only and composite owner unlink queries.
- `practice_sets (source_problem_id, user_id)`: `practice_sets_source_owner_idx`. Supports both parent-only and composite owner unlink queries.
- `practice_attempts (user_id)`: `practice_attempts_user_fk_idx`. Supports account deletion and user-scoped lookups.
- `problem_attempts (user_id)`: `problem_attempts_user_fk_idx`. Supports account deletion and user-scoped lookups.
- `problem_help_messages (user_id)`: `problem_help_messages_user_fk_idx`. Supports account deletion and user-scoped lookups.

Six exact composite findings intentionally do not receive an additional index: assignment_problems_owner_fk, conversation_messages_session_id_user_id_fkey, practice_attempts_owner_fk, practice_questions_set_owner_fk, problem_attempts_owner_fk, problem_help_messages_owner_fk. Their parent-ID-leading indexes already narrow the referential lookup by globally unique parent identifier; owner is enforced by existing constraints. The existing indexes also preserve ordering by created_at or question_order. Do not add a redundant composite based solely on the advisor.

## Unused indexes (11)
- Index `anonymous_events_budget_idx` on table `stepwise_usage.anonymous_events` has not been used
- Index `problem_help_messages_problem_id_idx` on table `public.problem_help_messages` has not been used
- Index `problem_attempts_problem_id_idx` on table `public.problem_attempts` has not been used
- Index `practice_attempts_question_id_idx` on table `public.practice_attempts` has not been used
- Index `learning_signals_user_created_idx` on table `public.learning_signals` has not been used
- Index `sessions_user_created_idx` on table `public.sessions` has not been used
- Index `learning_memories_user_created_idx` on table `public.learning_memories` has not been used
- Index `learning_memories_user_topic_idx` on table `public.learning_memories` has not been used
- Index `usage_events_entitlement_idx` on table `stepwise_usage.usage_events` has not been used
- Index `usage_events_budget_idx` on table `stepwise_usage.usage_events` has not been used
- Index `usage_events_unsettled_idx` on table `stepwise_usage.usage_events` has not been used
Retain all: four support core usage/budget/recovery (including guest), three parent/created indexes support FK and chronological access, four user/created or user/topic indexes support account and learning queries. No representative traffic yet. Review again after a representative operating window, noting statistics reset and query plans. No index is dropped.

## Restricted security boundaries (14)
- `public.feedback_events`
- `stepwise_usage.ai_call_receipts`
- `stepwise_usage.ai_dispatch_control`
- `stepwise_usage.ai_emergency_stop_log`
- `stepwise_usage.ai_financial_adjustments`
- `stepwise_usage.ai_pricing_policies`
- `stepwise_usage.anonymous_budget_windows`
- `stepwise_usage.anonymous_events`
- `stepwise_usage.budget_windows`
- `stepwise_usage.entitlements`
- `stepwise_usage.usage_counters`
- `stepwise_usage.usage_events`
- `stepwise_usage.write_global_daily`
- `stepwise_usage.write_user_daily`
Intentional deny-by-default: RLS enabled, no policies, no direct anon/authenticated table or column privileges; test authorization and actual denied reads in both CI reconstruction paths. No policies added.

## Validation
Compare unforced EXPLAIN ANALYZE BUFFERS before/after using identical synthetic data, exact row counts and intended index selection; log shared blocks (not production latency). Test account cascade across tutoring and practice, scrub feedback, isolate unrelated account, and unlink session/source. Full historical replay, backup restore, regression and Preview build remain mandatory. Existing quota/AI safeguards stay enabled as designed (paid execution remains disabled in staging).

## Verified execution
Candidate commit 0fb68f6d, push run 52013729073 and PR run 52013734341 passed; preview Ready. All eight unforced plans switched from sequential scan to expected indexes with unchanged result cardinality. Shared blocks before/after: feedback 12/10, memories 115/18, signals 107/18, summaries 171/18, practice sets 8/3, each of the three attempt/help tables 107/82. Total 734/313 across this specific synthetic query set (not a production benchmark). Scaled account cascade, feedback privacy, unrelated-user retention and session/source unlink passed. All 14 restricted tables denied direct browser access on both reconstruction paths. Staging migration 20261226215118_stepwise_1b6g_fk_access_paths applied; eight indexes valid/ready, tracked auth/usage/receipt counts unchanged at zero, paid and guest dispatch disabled. Advisor FK findings fell from 18 to 6; unused-index findings rose from 11 to 19 because new indexes have no representative live traffic. Keep them based on demonstrated benchmark benefit. No new WARN findings.

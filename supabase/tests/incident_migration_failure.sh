#!/usr/bin/env bash
# Real migration failure and forward retry on a dedicated disposable CI clone.
set -euo pipefail
export LC_ALL=C
[[ "${GITHUB_ACTIONS:-}" = true && "${PGHOST:-}" = localhost && "${PGPORT:-}" = 5432 && "${PGUSER:-}" = postgres && "${PGDATABASE:-}" = stepwise_incident_migration ]] || { echo 'Refusing non-disposable CI target' >&2; exit 1; }
migration=supabase/migrations/20261226215118_stepwise_1b6g_fk_access_paths.sql
[[ -f "$migration" ]] || exit 1
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
[[ $(sql "select current_database()='stepwise_incident_migration' and not exists(select from auth.users) and not exists(select from public.feedback_events) and not exists(select from stepwise_usage.usage_events) and not exists(select from stepwise_usage.anonymous_events) and not exists(select from stepwise_usage.ai_call_receipts) and exists(select from stepwise_usage.ai_dispatch_control where singleton and not enabled and not guest_enabled)") == t ]]
# Use a synthetic user and ordinary application row, no real student data.
sql "insert into auth.users(id,email) values('e0000000-0000-4000-8000-000000000001','migration-drill@example.invalid'); insert into public.feedback_events(user_id,message) values('e0000000-0000-4000-8000-000000000001','Synthetic migration sentinel');"
# Force failure on the *last* CREATE INDEX in the real transactional migration.
sql "create index problem_help_messages_user_fk_idx on public.problem_help_messages(user_id)"
dump_schema(){ pg_dump --schema-only --schema=public --schema=stepwise_private --schema=stepwise_usage --schema=stepwise_auth --schema=auth | sed -E '/^\\(un)?restrict /d'; }
dump_data(){ pg_dump --data-only --schema=public --schema=stepwise_private --schema=stepwise_usage --schema=stepwise_auth --schema=auth | sed -E '/^\\(un)?restrict /d'; }
dump_schema > "$tmp/before.schema"
dump_data > "$tmp/before.data"
set +e
psql -X -v ON_ERROR_STOP=1 -f "$migration" > "$tmp/failure.log" 2>&1
rc=$?
set -e
[[ "$rc" = 3 ]]
grep -Fq 'relation "problem_help_messages_user_fk_idx" already exists' "$tmp/failure.log"
[[ $(grep -c '^CREATE INDEX$' "$tmp/failure.log") = 7 ]]
dump_schema > "$tmp/failed.schema"
dump_data > "$tmp/failed.data"
cmp "$tmp/before.schema" "$tmp/failed.schema"
cmp "$tmp/before.data" "$tmp/failed.data"
[[ $(sql "select to_regclass('public.feedback_events_user_fk_idx') is null and to_regclass('public.problem_help_messages_user_fk_idx') is not null") == t ]]
echo 'PASS: late migration failure rolled back every preceding change; schema, grants and data unchanged'
# Only remove the deliberately injected conflict, then reapply the unmodified real migration.
sql "drop index public.problem_help_messages_user_fk_idx"
psql -X -v ON_ERROR_STOP=1 -f "$migration"
dump_data > "$tmp/retry.data"
cmp "$tmp/before.data" "$tmp/retry.data"
[[ $(sql "select count(*) from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and i.indisvalid and i.indisready and c.relname in ('feedback_events_user_fk_idx','learning_memories_session_owner_idx','learning_signals_session_owner_idx','tutoring_summaries_session_owner_idx','practice_sets_source_owner_idx','practice_attempts_user_fk_idx','problem_attempts_user_fk_idx','problem_help_messages_user_fk_idx')") = 8 ]]
[[ $(sql "select exists(select from public.feedback_events where user_id='e0000000-0000-4000-8000-000000000001' and message='Synthetic migration sentinel') and exists(select from stepwise_usage.ai_dispatch_control where singleton and not enabled and not guest_enabled)") == t ]]
echo 'PASS: real migration forward retry; eight valid indexes, sentinel preserved, both paid gates disabled'

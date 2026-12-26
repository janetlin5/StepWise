#!/usr/bin/env bash
set -euo pipefail
[[ "${PGHOST:-}" = localhost && "${PGUSER:-}" = postgres && "${PGDATABASE:-}" = stepwise_hardened ]] || { echo 'Refusing non-disposable database'; exit 1; }
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
createdb -T "$PGDATABASE" stepwise_scale_test
export PGDATABASE=stepwise_scale_test
export PGOPTIONS="-c statement_timeout=15000 -c lock_timeout=10000"
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/performance_scale_fixture.sql
# Ensure a calendar change cannot invalidate the quota experiment silently.
utc_day=$(sql "select (clock_timestamp() at time zone 'UTC')::date")
actor=$(sql "select md5('scale-user-1')::uuid")
session=$(sql "select md5('scale-session-1-1')::uuid")
# Inspect actual read plans under the service-role identity used by account APIs.
sql "set role service_role; explain(analyze,buffers,format json) select id,title from public.assignments where user_id='$actor' order by created_at desc limit 25;" > "$tmp/assignments.json"
sql "set role service_role; explain(analyze,buffers,format json) select id,status from public.learning_sessions where user_id='$actor' order by updated_at desc limit 25;" > "$tmp/conversations.json"
sql "set role service_role; explain(analyze,buffers,format json) select id,role,content from public.conversation_messages where user_id='$actor' and session_id='$session' order by created_at desc limit 200;" > "$tmp/messages.json"
python3 - "$tmp" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
checks = {
    "assignments": (8, {"assignments_user_id_idx"}),
    "conversations": (8, {"learning_sessions_user_updated_idx"}),
    "messages": (16, {"conversation_messages_session_created_idx","conversation_messages_user_created_idx"}),
}
def walk(node):
    yield node
    for child in node.get("Plans", []):
        yield from walk(child)
for name, (expected, accepted) in checks.items():
    entry=json.loads((root / (name+".json")).read_text())[0]
    plan=entry["Plan"]
    indexes={node["Index Name"] for node in walk(plan) if "Index Name" in node}
    if plan["Actual Rows"] != expected or not indexes.intersection(accepted):
        raise SystemExit(f"FAIL: {name}: unexpected row count or indexed access; indexes={sorted(indexes)}")
    print(f"PASS: {name}: rows={expected}, indexes={sorted(indexes)}, planning_ms={entry['Planning Time']}, execution_ms={entry['Execution Time']}, shared_hit_blocks={plan.get('Shared Hit Blocks',0)}, shared_read_blocks={plan.get('Shared Read Blocks',0)}")
PY
# Sixteen distinct accounts race for the final eight actual global slots.
# Per-account usage starts at eight, far below the individual limit (30).
start=$SECONDS
pids=()
for i in $(seq 1 16); do
  (
    if sql "set role service_role; insert into public.assignments(user_id,title) values(md5('scale-user-$i')::uuid,'Synthetic concurrency candidate');" > "$tmp/out-$i" 2> "$tmp/err-$i"; then
      echo success > "$tmp/status-$i"
    elif grep -q 'daily write capacity reached' "$tmp/err-$i"; then
      echo denied > "$tmp/status-$i"
    else
      echo unexpected > "$tmp/status-$i"
    fi
  ) &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ "$(grep -hxc success "$tmp"/status-* | awk '{s+=$1}END{print s}')" = 8 ]]
[[ "$(grep -hxc denied "$tmp"/status-* | awk '{s+=$1}END{print s}')" = 8 ]]
[[ "$(sql "select (clock_timestamp() at time zone 'UTC')::date")" = "$utc_day" ]] || { echo "UTC day rolled over; result inconclusive"; exit 1; }
[[ "$(sql 'select count(*) from public.assignments')" = 1000 ]]
[[ "$(sql "select used from stepwise_usage.write_global_daily where day_utc='$utc_day' and action='assignment'")" = 1000 ]]
[[ "$(sql "select sum(used) from stepwise_usage.write_user_daily where day_utc='$utc_day' and action='assignment'")" = 1000 ]]
[[ "$(sql "select count(*) from stepwise_usage.write_user_daily where day_utc='$utc_day' and action='assignment' and used=9")" = 8 ]]
[[ "$(sql "select count(*) from public.assignments where title='Synthetic concurrency candidate'")" = 8 ]]
echo "PASS: 16 independent connections: 8 accepted / 8 denied at real 1,000-row global ceiling; committed rows and both counter levels agree; elapsed ${SECONDS}s"
# The entire clone is disposable with no staging access; no fixture artifact is uploaded.

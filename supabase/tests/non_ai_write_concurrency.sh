#!/usr/bin/env bash
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_hardened|stepwise_hardened_replay) ;; *) exit 1;; esac
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
u=$(sql 'select gen_random_uuid()'); day="(clock_timestamp() at time zone 'UTC')::date"
sql "insert into auth.users(id,email) values('$u','write-race@example.invalid');"
sql "set role service_role; insert into public.feedback_events(user_id,message) select '$u','synthetic' from generate_series(1,9);"
pids=()
for i in 1 2; do
 (if sql "set role service_role; insert into public.feedback_events(user_id,message) values('$u','race')" > "$tmp/out$i" 2> "$tmp/err$i"; then echo success > "$tmp/status$i"; else echo denied > "$tmp/status$i"; fi) &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ $(grep -hxc success "$tmp/status"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(grep -hxc denied "$tmp/status"* | awk '{s+=$1}END{print s}') == 1 ]]
grep -q 'daily write limit reached' "$tmp/err1" "$tmp/err2"
[[ $(sql "select count(*) from public.feedback_events where user_id='$u'") == 10 ]]
[[ $(sql "select used from stepwise_usage.write_user_daily where day_utc=$day and action='feedback' and user_id='$u'") == 10 ]]
[[ $(sql "select used from stepwise_usage.write_global_daily where day_utc=$day and action='feedback'") == 10 ]]
echo 'Independent-connection non-AI write quota race passed'

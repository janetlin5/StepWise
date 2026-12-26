#!/usr/bin/env bash
set -euo pipefail
[[ "${PGDATABASE:-}" == stepwise_test || "${PGDATABASE:-}" == stepwise_replay ]] || { echo 'disposable DB required'; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
month="date_trunc('month',now() at time zone 'UTC')::date"
day="(now() at time zone 'UTC')::date"
sql "update stepwise_usage.budget_windows set limit_microusd=100000 where month_start=$month; insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values($month,100000);"
session=$(sql 'select gen_random_uuid()')
for i in $(seq 1 12); do
  (sql "select public.stepwise_transition_anonymous_usage('reserve','$session',gen_random_uuid(),'ai_message',decode(repeat('aa',32),'hex'),decode(lpad(to_hex($i),64,'0'),'hex'),$day,100)->>'decision'" > "$tmp/$i") &
done
wait
[[ $(grep -hxc reserved "$tmp/"* | awk '{s+=$1}END{print s}') == 5 ]]
[[ $(grep -hxc quota_exceeded "$tmp/"* | awk '{s+=$1}END{print s}') == 7 ]]
[[ $(sql "select reserved_microusd from stepwise_usage.anonymous_budget_windows where month_start=$month") == 500 ]]
# Separate sessions, same network, competing for the final two budget slots.
sql "update stepwise_usage.anonymous_budget_windows set limit_microusd=700 where month_start=$month"
for i in $(seq 1 8); do
  (sql "select public.stepwise_transition_anonymous_usage('reserve',gen_random_uuid(),gen_random_uuid(),'upload_analysis',decode(repeat('aa',32),'hex'),decode(repeat('ee',32),'hex'),$day,100)->>'decision'" > "$tmp/b$i") &
done
wait
[[ $(grep -hxc reserved "$tmp/b"* | awk '{s+=$1}END{print s}') == 2 ]]
[[ $(grep -hxc budget_exceeded "$tmp/b"* | awk '{s+=$1}END{print s}') == 6 ]]
[[ $(sql "select reserved_microusd from stepwise_usage.anonymous_budget_windows where month_start=$month") == 700 ]]
echo 'Anonymous trial concurrent quota and budget checks passed'

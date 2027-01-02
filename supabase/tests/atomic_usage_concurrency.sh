#!/usr/bin/env bash
# Disposable CI databases ONLY. Real independent connections, no provider calls.
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_test|stepwise_replay) ;; *) echo "Refusing non-CI target" >&2; exit 1;; esac
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
sql() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
u=a0000000-0000-4000-8000-000000000081
v=a0000000-0000-4000-8000-000000000082
k=a0000000-0000-4000-8000-000000000083
fp="decode(repeat('ab',32),'hex')"
sql -c "insert into auth.users(id,email) values ('$u','usage81@example.invalid'),('$v','usage82@example.invalid'); insert into stepwise_usage.budget_windows values(date_trunc('month',now() at time zone 'UTC')::date,1000,0,0);"
pids=()
for i in $(seq 1 12); do
  who=$u; if (( i % 2 == 0 )); then who=$v; fi
  sql -c "set role service_role; select public.stepwise_transition_usage('reserve','$who',gen_random_uuid(),'ai_message',$fp,100)->>'decision';" > "$tmp/budget-$i" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
cat "$tmp"/budget-* | sort | uniq -c
test "$(grep -hxc reserved "$tmp"/budget-* | awk '{s+=$1} END {print s}')" = 10
test "$(grep -hxc budget_exceeded "$tmp"/budget-* | awk '{s+=$1} END {print s}')" = 2
test "$(sql -c "select reserved_microusd from stepwise_usage.budget_windows")" = 1000
test "$(sql -c "select sum(reserved_count) from stepwise_usage.usage_counters")" = 10
sql -c "select public.stepwise_transition_usage('release',user_id,request_id,event_type,request_fingerprint) from stepwise_usage.usage_events where status='reserved';" >/dev/null
test "$(sql -c "select reserved_microusd from stepwise_usage.budget_windows")" = 0
for action in reserve claim; do
  pids=()
  for i in 1 2; do
    if [ "$action" = reserve ]; then args="100"; good=reserved; else args="p_provider=>'mock',p_model=>'mock'"; good=claimed; fi
    sql -c "set role service_role; select public.stepwise_transition_usage('$action','$u','$k','ai_message',$fp,$args)->>'decision';" > "$tmp/$action-$i" &
    pids+=("$!")
  done
  for pid in "${pids[@]}"; do wait "$pid"; done
  test "$(grep -hxc "$good" "$tmp/$action-"* | awk '{s+=$1} END {print s}')" = 1
  test "$(grep -hxc replay "$tmp/$action-"* | awk '{s+=$1} END {print s}')" = 1
done
test "$(sql -c "select reserved_microusd from stepwise_usage.budget_windows")" = 100
test "$(sql -c "select public.stepwise_transition_usage('complete','$u','$k','ai_message',$fp,p_actual=>150,p_input_tokens=>10,p_output_tokens=>20)->>'decision'")" = completed
test "$(sql -c "select reserved_microusd||':'||spent_microusd from stepwise_usage.budget_windows")" = "0:150"
echo "Independent-connection budget and idempotency race regression passed"

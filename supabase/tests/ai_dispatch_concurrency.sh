#!/usr/bin/env bash
# Disposable CI database only; no provider requests.
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_test|stepwise_replay) ;; *) echo 'Refusing non-CI target' >&2; exit 1;; esac
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
m="date_trunc('month',now() at time zone 'UTC')::date"
d="(now() at time zone 'UTC')::date"
s=$(sql 'select gen_random_uuid()'); k=$(sql 'select gen_random_uuid()')
f="decode(repeat('aa',32),'hex')"; net="decode(repeat('12',32),'hex')"; hash="decode(repeat('cd',32),'hex')"
sql "update stepwise_usage.anonymous_budget_windows set limit_microusd=1000 where month_start=$m; update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='test',policy_sha256=$hash where singleton;"
[[ $(sql "set role service_role; select public.stepwise_transition_anonymous_usage('reserve','$s','$k','ai_message',$f,$net,$d,200)->>'decision'") == reserved ]]
pids=()
for i in 1 2; do
 sql "set role service_role; select public.stepwise_authorize_ai_dispatch('dispatch','$s','$k',true,'ai_message',$f,1,100,'openai','mock','test',$hash)->>'decision'" > "$tmp/$i" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ $(grep -hxc authorized "$tmp/"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(grep -hxc replay "$tmp/"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(sql "select dispatch_count||':'||dispatch_ceiling_microusd from stepwise_usage.anonymous_events where request_id='$k'") == "1:100" ]]
sql "update stepwise_usage.ai_dispatch_control set enabled=false where singleton"
[[ $(sql "set role service_role; select public.stepwise_authorize_ai_dispatch('dispatch','$s','$k',true,'ai_message',$f,2,100,'openai','mock','test',$hash)->>'decision'") == disabled ]]
echo 'Independent-connection duplicate dispatch and kill-switch regression passed'

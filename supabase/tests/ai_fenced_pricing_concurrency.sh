#!/usr/bin/env bash
# Disposable PostgreSQL only; synthetic provider evidence.
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_hardened|stepwise_hardened_replay) ;; *) exit 1;; esac
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
m="date_trunc('month',now() at time zone 'UTC')::date"; d="(now() at time zone 'UTC')::date"
s=$(sql 'select gen_random_uuid()'); k=$(sql 'select gen_random_uuid()'); e1=$(sql 'select gen_random_uuid()'); e2=$(sql 'select gen_random_uuid()'); a=$(sql 'select gen_random_uuid()')
f="decode(repeat('aa',32),'hex')"; net="decode(repeat('bb',32),'hex')"
raw='{"version":"race-v2","models":{"mock":{"maxInputTokens":100,"inputMicrousdPerMillion":1000000,"cachedInputMicrousdPerMillion":500000,"outputMicrousdPerMillion":2000000,"responseModels":["mock-1"]}}}'
h=$(sql "select encode(stepwise_usage.register_ai_pricing_policy('$raw'),'hex')")
hash="decode('$h','hex')"
sql "insert into stepwise_usage.budget_windows(month_start,limit_microusd) values($m,5000); insert into stepwise_usage.anonymous_budget_windows(month_start,limit_microusd) values($m,2000); update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true,policy_version='race-v2',policy_sha256=$hash where singleton;"
[[ $(sql "set role service_role; select public.stepwise_transition_anonymous_usage('reserve','$s','$k','ai_message',$f,$net,$d,500)->>'decision'") == reserved ]]
pids=()
for e in "$e1" "$e2"; do
 sql "set role service_role; select public.stepwise_authorize_ai_dispatch_v2('dispatch','$s','$k',true,'ai_message',$f,1,120,'openai','mock','race-v2',$hash,'$e',10)->>'decision'" > "$tmp/$e" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ $(grep -hxc authorized "$tmp/"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(grep -hxc invalid_state "$tmp/"* | awk '{s+=$1}END{print s}') == 1 ]]
e=$(sql "select execution_id from stepwise_usage.anonymous_events where request_id='$k'")
r=$(sql "select id from stepwise_usage.ai_call_receipts where anonymous_request_id='$k'")
pids=()
for i in 1 2; do
 sql "set role service_role; select public.stepwise_record_ai_call_v2('record','$s','$k',true,'ai_message',$f,1,29,20,2,5,'mock-1','chatcmpl-race','$e','$r','req-race')->>'decision'" > "$tmp/r$i" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ $(grep -hxc recorded "$tmp/r"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(grep -hxc replay "$tmp/r"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(sql "set role service_role; select public.stepwise_transition_anonymous_usage('complete','$s','$k','ai_message',$f,$net,$d,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision'") == completed ]]
pids=()
for i in 1 2; do
 sql "select stepwise_usage.adjust_ai_receipt('$a','$r',5,'synthetic-race')->>'decision'" > "$tmp/a$i" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ $(grep -hxc adjusted "$tmp/a"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(grep -hxc replay "$tmp/a"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(sql "select spent_microusd||':'||reserved_microusd from stepwise_usage.budget_windows where month_start=$m") == "34:0" ]]
[[ $(sql "select spent_microusd||':'||reserved_microusd from stepwise_usage.anonymous_budget_windows where month_start=$m") == "34:0" ]]
echo 'Independent fenced dispatch, receipt, and financial-adjustment races passed'

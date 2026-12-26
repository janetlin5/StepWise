#!/usr/bin/env bash
# Independent connections, synthetic receipts only. Never target live Supabase.
set -euo pipefail
[[ "${PGHOST:-}" = localhost && "${PGUSER:-}" = postgres ]] || exit 1
case "${PGDATABASE:-}" in stepwise_hardened|stepwise_hardened_replay) ;; *) exit 1;; esac
base="$PGDATABASE"; export PGDATABASE="${base}_dispatch_cap"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
createdb -T "$base" "$PGDATABASE"
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
m="date_trunc('month',now() at time zone 'UTC')::date"
u=$(sql 'select gen_random_uuid()'); v=$(sql 'select gen_random_uuid()')
keys=(); execs=(); types=(ai_message upload_analysis practice_generation)
f="decode(repeat('aa',32),'hex')"
raw='{"version":"cap-race-v1","models":{"mock":{"maxInputTokens":100,"inputMicrousdPerMillion":1000000,"cachedInputMicrousdPerMillion":500000,"outputMicrousdPerMillion":2000000,"responseModels":["mock-1"]}}}'
h=$(sql "select encode(stepwise_usage.register_ai_pricing_policy('$raw'),'hex')")
hash="decode('$h','hex')"
sql "insert into auth.users(id,email) values('$u','cap-a@example.invalid'),('$v','cap-b@example.invalid'); insert into stepwise_usage.budget_windows(month_start,limit_microusd) values($m,10000); update stepwise_usage.ai_dispatch_control set enabled=true,policy_version='cap-race-v1',policy_sha256=$hash where singleton;"
reserve(){ sql "set role service_role; select public.stepwise_transition_usage('reserve','$1','$2','$3',$f,500)->>'decision'"; }
dispatch(){ sql "set role service_role; select public.stepwise_authorize_ai_dispatch_v2('dispatch','$1','$2',false,'$3',$f,${5:-1},120,'openai','mock','cap-race-v1',$hash,'$4',10)->>'decision'"; }
for i in 0 1 2; do
 keys[i]=$(sql 'select gen_random_uuid()'); execs[i]=$(sql 'select gen_random_uuid()')
 [[ $(reserve "$u" "${keys[i]}" "${types[i]}") == reserved ]]
done
pids=()
for i in 0 1 2; do
 dispatch "$u" "${keys[i]}" "${types[i]}" "${execs[i]}" > "$tmp/$i" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ $(grep -hxc authorized "$tmp/"* | awk '{s+=$1}END{print s}') == 2 ]]
[[ $(grep -hxc concurrency_limited "$tmp/"* | awk '{s+=$1}END{print s}') == 1 ]]
[[ $(sql "select count(*) from stepwise_usage.usage_events where user_id='$u' and status='processing' and active_dispatch_slot in(1,2)") == 2 ]]
[[ $(sql "select count(*) from stepwise_usage.ai_call_receipts r join stepwise_usage.usage_events e on e.id=r.registered_event_id where e.user_id='$u'") == 2 ]]
[[ $(sql "select count(*) from stepwise_usage.usage_events where user_id='$u' and status='reserved' and active_dispatch_slot is null and dispatch_count=0") == 1 ]]
wins=(); rejected=0
for i in 0 1 2; do if [[ $(cat "$tmp/$i") == authorized ]]; then wins+=("$i"); else rejected=$i; fi; done
a=${wins[0]}; b=${wins[1]}
# Constraint backstop: owner cannot assign a second active row to the same slot.
sql "do \$\$ begin begin update stepwise_usage.usage_events set active_dispatch_slot=(select active_dispatch_slot from stepwise_usage.usage_events where request_id='${keys[a]}' and user_id='$u') where request_id='${keys[b]}' and user_id='$u'; raise exception 'unique slot guard failed'; exception when unique_violation then null; end; end \$\$;"
# An independent account can obtain its own slot despite A being full.
vk=$(sql 'select gen_random_uuid()'); ve=$(sql 'select gen_random_uuid()')
[[ $(reserve "$v" "$vk" ai_message) == reserved ]]
[[ $(dispatch "$v" "$vk" ai_message "$ve") == authorized ]]
# The third reservation remains unused and can be released without spending.
[[ $(sql "set role service_role; select public.stepwise_transition_usage('release','$u','${keys[rejected]}','${types[rejected]}',$f)->>'decision'") == released ]]
[[ $(sql "select spent_microusd||':'||reserved_microusd from stepwise_usage.budget_windows where month_start=$m") == "0:1500" ]]
# A valid subsequent measured subcall reuses its request slot; no double-count.
corr=$(sql "select r.id from stepwise_usage.ai_call_receipts r join stepwise_usage.usage_events e on e.id=r.registered_event_id where e.user_id='$u' and e.request_id='${keys[a]}' and r.ordinal=1")
[[ $(sql "set role service_role; select public.stepwise_record_ai_call_v2('record','$u','${keys[a]}',false,'${types[a]}',$f,1,29,20,2,5,'mock-1','chatcmpl-cap-a','${execs[a]}','$corr','req-cap-a')->>'decision'") == recorded ]]
[[ $(dispatch "$u" "${keys[a]}" "${types[a]}" "${execs[a]}" 2) == authorized ]]
[[ $(sql "select count(*) from stepwise_usage.usage_events where user_id='$u' and status='processing'") == 2 ]]
# Uncertain and expired executions do not restore a slot. NULL legacy slot still counts.
[[ $(sql "set role service_role; select public.stepwise_transition_usage('uncertain','$u','${keys[a]}','${types[a]}',$f)->>'decision'") == uncertain ]]
sql "update stepwise_usage.usage_events set lease_expires_at=clock_timestamp()-interval '1 second',active_dispatch_slot=null where user_id='$u' and request_id='${keys[a]}'"
next=$(sql 'select gen_random_uuid()'); nx=$(sql 'select gen_random_uuid()')
[[ $(reserve "$u" "$next" ai_message) == reserved ]]
[[ $(dispatch "$u" "$next" ai_message "$nx") == concurrency_limited ]]
# Evidence-backed completion of the other request frees precisely one slot.
corr=$(sql "select r.id from stepwise_usage.ai_call_receipts r join stepwise_usage.usage_events e on e.id=r.registered_event_id where e.user_id='$u' and e.request_id='${keys[b]}' and r.ordinal=1")
[[ $(sql "set role service_role; select public.stepwise_record_ai_call_v2('record','$u','${keys[b]}',false,'${types[b]}',$f,1,29,20,2,5,'mock-1','chatcmpl-cap-b','${execs[b]}','$corr','req-cap-b')->>'decision'") == recorded ]]
[[ $(sql "set role service_role; select public.stepwise_transition_usage('complete','$u','${keys[b]}','${types[b]}',$f,p_actual=>29,p_input_tokens=>20,p_output_tokens=>5)->>'decision'") == completed ]]
[[ $(dispatch "$u" "$next" ai_message "$nx") == authorized ]]
[[ $(sql "select count(*) from stepwise_usage.usage_events where user_id='$u' and status in ('processing','uncertain')") == 2 ]]
echo 'PASS: two-account dispatch slot contention, no denied receipt, unused release, subsequent call, legacy uncertain hold, evidence-backed slot reuse'

# Prior UTC month pending legacy claim must consume capacity in a new month.
w=$(sql 'select gen_random_uuid()'); oldk=$(sql 'select gen_random_uuid()')
prior="($m - interval '1 month')::date"
sql "insert into auth.users(id,email) values('$w','cap-month@example.invalid'); insert into stepwise_usage.budget_windows(month_start,limit_microusd,reserved_microusd) values($prior,10000,500); insert into stepwise_usage.usage_counters(user_id,event_type,window_kind,window_start,reserved_count) values('$w','ai_message','day',$prior,1); insert into stepwise_usage.usage_events(user_id,event_type,request_id,request_fingerprint,policy_version,plan,window_kind,window_start,budget_month,status,estimated_microusd,created_at,started_at,provider,model) values('$w','ai_message','$oldk',$f,1,'free','day',$prior,$prior,'processing',500,$prior::timestamp at time zone 'UTC',$prior::timestamp at time zone 'UTC','openai','mock');"
wk1=$(sql 'select gen_random_uuid()'); we1=$(sql 'select gen_random_uuid()')
wk2=$(sql 'select gen_random_uuid()'); we2=$(sql 'select gen_random_uuid()')
[[ $(reserve "$w" "$wk1" upload_analysis) == reserved ]]
[[ $(reserve "$w" "$wk2" practice_generation) == reserved ]]
[[ $(dispatch "$w" "$wk1" upload_analysis "$we1") == authorized ]]
[[ $(dispatch "$w" "$wk2" practice_generation "$we2") == concurrency_limited ]]
[[ $(sql "select count(*) from stepwise_usage.usage_events where user_id='$w' and status in ('processing','uncertain')") == 2 ]]
echo 'PASS: previous UTC month unresolved legacy dispatch still consumes account capacity'

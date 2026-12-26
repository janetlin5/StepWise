#!/usr/bin/env bash
# Disposable CI only. All provider evidence is synthetic.
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_hardened|stepwise_hardened_replay) ;; *) echo 'Refusing non-CI target' >&2; exit 1;; esac
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
m="date_trunc('month',now() at time zone 'UTC')::date"; d="(now() at time zone 'UTC')::date"
s=$(sql 'select gen_random_uuid()'); k=$(sql 'select gen_random_uuid()'); ex=$(sql 'select gen_random_uuid()'); stopid=$(sql 'select gen_random_uuid()')
f="decode(repeat('ac',32),'hex')"; net="decode(repeat('bc',32),'hex')"
hash="(select policy_sha256 from stepwise_usage.ai_pricing_policies where policy_version='race-v2')"
h=$(sql "select encode($hash,'hex')")
hash="decode('$h','hex')"
[[ $(sql "set role service_role; select public.stepwise_transition_anonymous_usage('reserve','$s','$k','ai_message',$f,$net,$d,500)->>'decision'") == reserved ]]
# Wait for a live transaction's sleep, which occurs after the gate lock and update.
PGAPPNAME=stepwise_stop_race sql "begin; select stepwise_usage.stop_paid_ai('$stopid','synthetic_test')->>'decision'; select pg_sleep(2); commit" > "$tmp/stop" &
pid=$!
ready=false
for i in $(seq 1 100); do
 if [[ $(sql "select exists(select from pg_stat_activity where application_name='stepwise_stop_race' and wait_event='PgSleep')") == t ]]; then ready=true;break;fi
 sleep 0.03
done
[[ "$ready" == true ]]
[[ $(sql "set role service_role; select public.stepwise_authorize_ai_dispatch_v2('dispatch','$s','$k',true,'ai_message',$f,1,120,'openai','mock','race-v2',$hash,'$ex',10)->>'decision'") == disabled ]]
wait "$pid"
grep -qx stopped "$tmp/stop"
[[ $(sql "select dispatch_count from stepwise_usage.anonymous_events where request_id='$k'") == 0 ]]
[[ $(sql "select count(*) from stepwise_usage.ai_emergency_stop_log where id='$stopid'") == 1 ]]
# Synthetic re-enable only in disposable CI; then authorize first and stop second.
sql "update stepwise_usage.ai_dispatch_control set enabled=true,guest_enabled=true where singleton"
stop2=$(sql 'select gen_random_uuid()')
PGAPPNAME=stepwise_dispatch_race sql "begin; set local role service_role; select public.stepwise_authorize_ai_dispatch_v2('dispatch','$s','$k',true,'ai_message',$f,1,120,'openai','mock','race-v2',$hash,'$ex',10)->>'decision'; select pg_sleep(2); commit" > "$tmp/dispatch" &
pid=$!
ready=false
for i in $(seq 1 100); do
 if [[ $(sql "select exists(select from pg_stat_activity where application_name='stepwise_dispatch_race' and wait_event='PgSleep')") == t ]]; then ready=true;break;fi
 sleep 0.03
done
[[ "$ready" == true ]]
[[ $(sql "select stepwise_usage.stop_paid_ai('$stop2','synthetic_test')->>'decision'") == stopped ]]
wait "$pid"
grep -qx authorized "$tmp/dispatch"
[[ $(sql "select dispatch_count from stepwise_usage.anonymous_events where request_id='$k'") == 1 ]]
[[ $(sql "set role service_role; select public.stepwise_authorize_ai_dispatch_v2('dispatch','$s','$k',true,'ai_message',$f,2,120,'openai','mock','race-v2',$hash,'$ex',10)->>'decision'") == disabled ]]
[[ $(sql "select stepwise_usage.stop_paid_ai('$stop2','synthetic_test')->>'decision'") == replay ]]
[[ $(sql "select count(*) from stepwise_usage.ai_emergency_stop_log where id='$stop2'") == 1 ]]
# The already-authorized call remains held. The stop never cancels or releases it.
[[ $(sql "select status from stepwise_usage.anonymous_events where request_id='$k'") == processing ]]
echo 'Independent dispatch-before-stop and stop-before-dispatch races passed'

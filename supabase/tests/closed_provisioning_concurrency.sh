#!/usr/bin/env bash
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_eligibility|stepwise_eligibility_replay) ;; *) exit 1;; esac
[[ "${PGHOST:-}" = localhost && "${PGPORT:-}" = 5432 && "${GITHUB_ACTIONS:-}" = true ]] || exit 1
o=24600000-0000-4000-8000-000000000001
os=24600000-0000-4000-8000-000000000002
u=24600000-0000-4000-8000-000000000003
us=24600000-0000-4000-8000-000000000004
r=24600000-0000-4000-8000-000000000005
s=24600000-0000-4000-8000-000000000006
k=24600000-0000-4000-8000-000000000007
tmp=$(mktemp -d)
cleanup(){ psql -X -q -v ON_ERROR_STOP=1 -c "delete from stepwise_auth.tutor_eligibility where user_id='$u'; delete from stepwise_enrollment.reviewed_evidence where review_id='$r'; delete from stepwise_enrollment.verification_method where method_version='synthetic-race'; delete from auth.users where id in ('$o','$u');" >/dev/null; rm -rf "$tmp"; }
trap cleanup EXIT
psql -X -q -v ON_ERROR_STOP=1 <<SQL
insert into auth.users(id,email) values('$o','race-operator@example.invalid'),('$u','race-learner@example.invalid');
insert into auth.sessions(id,user_id) values('$os','$o'),('$us','$u');
insert into stepwise_enrollment.enrollment_operator values('$o',now(),now()+interval '1 day',true);
insert into stepwise_enrollment.verification_method values('synthetic-race',now(),now()+interval '1 day',true,gen_random_uuid());
insert into stepwise_enrollment.reviewed_evidence values('$r','$s','$o','US','18_plus','pilot-enrollment-v1','synthetic-race',gen_random_uuid(),now(),null,null,now(),now(),now()+interval '1 day',null,null);
set request.jwt.claim.sub='$o';
set request.jwt.claims='{"sub":"$o","session_id":"$os","aal":"aal2"}';
do \$\$ begin if not stepwise_enrollment.prepare_provisioning('$r','$s','$u','$k',decode(repeat('ab',32),'hex'),decode(repeat('cd',32),'hex'),now()+interval '10 minutes') then raise exception 'prepare failed';end if;end \$\$;
SQL
claims="set request.jwt.claim.sub='$u'; set request.jwt.claims='{\"sub\":\"$u\",\"session_id\":\"$us\",\"aal\":\"aal1\"}';"
psql -X -qAt -v ON_ERROR_STOP=1 -c "$claims select stepwise_enrollment.finalize_provisioning('$r','$s','$k',decode(repeat('ab',32),'hex'),decode(repeat('cd',32),'hex'));" >"$tmp/f" & a=$!
psql -X -qAt -v ON_ERROR_STOP=1 -c "$claims select stepwise_enrollment.withdraw_provisioning('$r');" >"$tmp/w" & b=$!
wait "$a"; wait "$b"
test "$(cat "$tmp/w")" = t
test "$(psql -X -qAt -v ON_ERROR_STOP=1 -c "select stepwise_auth.tutor_eligibility_current('$u');")" = f
test "$(psql -X -qAt -v ON_ERROR_STOP=1 -c "select count(*) from stepwise_enrollment.reviewed_evidence where review_id='$r' and revoked_at is not null;")" = 1
test "$(psql -X -qAt -v ON_ERROR_STOP=1 -c "$claims select stepwise_enrollment.finalize_provisioning('$r','$s','$k',decode(repeat('ab',32),'hex'),decode(repeat('cd',32),'hex'));")" = f
echo 'PASS: finalize/withdraw race ends revoked; retry cannot reactivate'

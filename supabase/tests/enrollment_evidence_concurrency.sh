#!/usr/bin/env bash
set -euo pipefail
case "${PGDATABASE:-}" in stepwise_eligibility|stepwise_eligibility_replay) ;; *) exit 1;; esac
# Only disposable databases. Fixed synthetic opaque identifiers; cleanup on exit.
review=12300000-0000-4000-8000-000000000001
subject=12300000-0000-4000-8000-000000000002
target=12300000-0000-4000-8000-000000000003
operator=12300000-0000-4000-8000-000000000004
tmp=$(mktemp -d)
cleanup(){ psql -X -v ON_ERROR_STOP=1 -q -c "delete from stepwise_enrollment.reviewed_evidence where review_id='$review';" >/dev/null; rm -rf "$tmp"; }
trap cleanup EXIT
psql -X -v ON_ERROR_STOP=1 -q <<SQL
insert into stepwise_enrollment.reviewed_evidence values('$review','$subject','$operator','US','18_plus','pilot-enrollment-v1','synthetic',gen_random_uuid(),now(),null,null,now(),now(),now()+interval '1 day',null,null);
SQL
sql="select stepwise_enrollment.issue_invitation('$review','$subject','$target',decode(repeat('aa',32),'hex'),'$operator',now()+interval '1 hour');"
psql -X -At -v ON_ERROR_STOP=1 -c "$sql" >"$tmp/1" & p1=$!
psql -X -At -v ON_ERROR_STOP=1 -c "$sql" >"$tmp/2" & p2=$!
wait "$p1"; wait "$p2"
test "$(cat "$tmp/1" "$tmp/2" | sort | tr '\n' ' ')" = 'f t '
sql="select stepwise_enrollment.consume_invitation('$review','$subject','$target',decode(repeat('aa',32),'hex'));"
psql -X -At -v ON_ERROR_STOP=1 -c "$sql" >"$tmp/1" & p1=$!
psql -X -At -v ON_ERROR_STOP=1 -c "$sql" >"$tmp/2" & p2=$!
wait "$p1"; wait "$p2"
test "$(cat "$tmp/1" "$tmp/2" | sort | tr '\n' ' ')" = 'f t '
test "$(psql -X -At -v ON_ERROR_STOP=1 -c "select count(*) from stepwise_enrollment.invitation where review_id='$review' and consumed_at is not null and token_digest is null;")" = 1
echo 'PASS: concurrent issue and consumption each permit exactly one winner'

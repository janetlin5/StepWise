#!/usr/bin/env bash
set -euo pipefail
A=a0000000-0000-4000-8000-000000000051
S=b0000000-0000-4000-8000-000000000051
psql -X -v ON_ERROR_STOP=1 -c "insert into auth.users(id,email) values ('$A','qa51@example.invalid'); insert into public.assignments(id,user_id,title) values ('$S','$A','QA');"
for i in $(seq 1 12); do
  psql -X -v ON_ERROR_STOP=1 -c "set role service_role; insert into public.assignment_problems(assignment_id,user_id,question) values ('$S','$A','x=$i');" &
  pids[$i]=$!
done
failed=0
for i in $(seq 1 12); do wait "${pids[$i]}" || failed=1; done
test "$failed" = 0
test "$(psql -X -At -v ON_ERROR_STOP=1 -c "select count(*)=12 and count(distinct problem_order)=12 and min(problem_order)=1 and max(problem_order)=12 from public.assignment_problems where assignment_id='$S'")" = t
echo "Concurrent assignment inserts passed"

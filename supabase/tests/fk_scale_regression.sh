#!/usr/bin/env bash
set -euo pipefail
[[ "${PGHOST:-}" = localhost && "${PGUSER:-}" = postgres && "${PGDATABASE:-}" = stepwise_fk_test ]] || { echo 'Refusing non-disposable database'; exit 1; }
[[ "$#" = 1 && "$1" = supabase/*/*.sql ]] || exit 1
export PGOPTIONS="-c statement_timeout=30000 -c lock_timeout=10000"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/fk_scale_fixture.sql
python3 - "$1" <<'PY'
import json, subprocess, sys
def sql(query):
    return subprocess.check_output(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-c",query],text=True).strip()
user=sql("select md5('fk-user-1')::uuid")
session=sql("select md5('fk-session-1-1')::uuid")
problem=sql("select md5('fk-problem-1-1')::uuid")
checks=[
    ("feedback_events","user_id",user,"feedback_events_user_fk_idx",8),
    ("learning_memories","session_id",session,"learning_memories_session_owner_idx",16),
    ("learning_signals","session_id",session,"learning_signals_session_owner_idx",16),
    ("tutoring_summaries","session_id",session,"tutoring_summaries_session_owner_idx",16),
    ("practice_sets","source_problem_id",problem,"practice_sets_source_owner_idx",1),
    ("practice_attempts","user_id",user,"practice_attempts_user_fk_idx",80),
    ("problem_attempts","user_id",user,"problem_attempts_user_fk_idx",80),
    ("problem_help_messages","user_id",user,"problem_help_messages_user_fk_idx",80),
]
def walk(node):
    yield node
    for child in node.get("Plans",[]): yield from walk(child)
def plan(t,c,v):
    return json.loads(sql(f"explain (analyze,buffers,format json) select id from public.{t} where {c}='{v}'"))[0]["Plan"]
before={t:plan(t,c,v) for t,c,v,_,_ in checks}
subprocess.run(["psql","-X","-v","ON_ERROR_STOP=1","-f",sys.argv[1]],check=True)
sql("analyze")
for t,c,v,idx,rows in checks:
    old=before[t]
    new=plan(t,c,v)
    indexes={n["Index Name"] for n in walk(new) if "Index Name" in n}
    if old["Actual Rows"]!=rows or new["Actual Rows"]!=rows or idx not in indexes:
        raise SystemExit(f"FAIL: {t}: before={old}, after={new}")
    if not any(n["Node Type"]=="Seq Scan" for n in walk(old)):
        raise SystemExit(f"FAIL: {t}: expected original full scan: {old}")
    def pages(p): return p.get("Shared Hit Blocks",0)+p.get("Shared Read Blocks",0)
    print(f"PASS: {t}: rows={rows}, index={idx}, shared_blocks_before={pages(old)}, shared_blocks_after={pages(new)}")
PY
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/fk_scale_deletion.sql

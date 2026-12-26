#!/usr/bin/env bash
# Offline CI drill. Never connect to Supabase or restore over an existing database.
set -euo pipefail
[[ "${PGHOST:-}" = localhost && "${PGUSER:-}" = postgres && "${PGDATABASE:-}" = stepwise_hardened ]] || { echo "Refusing non-disposable database"; exit 1; }
source_db=stepwise_backup_source
restore_db=stepwise_backup_restore
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
createdb -T "$PGDATABASE" "$source_db"
psql -X -v ON_ERROR_STOP=1 -d "$source_db" <<'SQL'
insert into auth.users(id,email) values
 ('bacc0000-0000-4000-8000-000000000001','restore-a@example.invalid'),
 ('bacc0000-0000-4000-8000-000000000002','restore-b@example.invalid');
insert into auth.sessions(id,user_id) values
 ('bacc0000-0000-4000-8000-000000000011','bacc0000-0000-4000-8000-000000000001'),
 ('bacc0000-0000-4000-8000-000000000012','bacc0000-0000-4000-8000-000000000002');
insert into public.assignments(id,user_id,title) values
 ('bacc0000-0000-4000-8000-000000000021','bacc0000-0000-4000-8000-000000000001','Synthetic restore A'),
 ('bacc0000-0000-4000-8000-000000000022','bacc0000-0000-4000-8000-000000000002','Synthetic restore B');
insert into public.learning_sessions(id,user_id) values
 ('bacc0000-0000-4000-8000-000000000031','bacc0000-0000-4000-8000-000000000001'),
 ('bacc0000-0000-4000-8000-000000000032','bacc0000-0000-4000-8000-000000000002');
insert into public.sessions(id,user_id) select id,user_id from public.learning_sessions where id in ('bacc0000-0000-4000-8000-000000000031','bacc0000-0000-4000-8000-000000000032');
SQL
start=$SECONDS
pg_dump --format=custom --file="$tmp/backup.dump" "$source_db"
test -s "$tmp/backup.dump"
createdb -T template0 "$restore_db"
# The new target is empty; clean/if-exists deals with the default public schema.
pg_restore --exit-on-error --clean --if-exists --dbname="$restore_db" "$tmp/backup.dump"
for db in "$source_db" "$restore_db"; do
  pg_dump --schema-only "$db" | sed '/^\\restrict /d; /^\\unrestrict /d' > "$tmp/$db.schema"
  # Table-qualified inserts and sequence setval statements; sorting removes physical row ordering.
  pg_dump --data-only --inserts "$db" | grep -E '^(INSERT INTO |SELECT pg_catalog.setval)' | LC_ALL=C sort > "$tmp/$db.data"
  test -s "$tmp/$db.data"
done
cmp "$tmp/$source_db.schema" "$tmp/$restore_db.schema"
cmp "$tmp/$source_db.data" "$tmp/$restore_db.data"
psql -X -v ON_ERROR_STOP=1 -d "$restore_db" <<'SQL'
begin;
do $$
declare u uuid:='bacc0000-0000-4000-8000-000000000001'; s uuid:='bacc0000-0000-4000-8000-000000000011'; a uuid:='bacc0000-0000-4000-8000-000000000021'; b uuid:='bacc0000-0000-4000-8000-000000000022'; l uuid:='bacc0000-0000-4000-8000-000000000031';
begin
 if current_database()<>'stepwise_backup_restore' then raise exception 'unexpected database'; end if;
 if (select count(*) from public.assignments where id in(a,b))<>2 then raise exception 'fixture data missing';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',s,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 if public.stepwise_session_active() is distinct from true or not exists(select from public.assignments where id=a) or exists(select from public.assignments where id=b) then raise exception 'restored RLS/session boundary failed';end if;
 execute 'reset role';
 if public.stepwise_update_session_status(u,l,'completed')->>'decision' is distinct from 'updated' then raise exception 'restored atomic status decision failed';end if;
 if (select status from public.learning_sessions where id=l) is distinct from 'completed' or (select completion_status from public.sessions where id=l) is distinct from 'completed' then raise exception 'restored atomic status persistence failed';end if;
 delete from auth.sessions where id=s;
 execute 'set local role authenticated';
 if public.stepwise_session_active() is distinct from false or exists(select from public.assignments where id=a) then raise exception 'restored revocation failed';end if;
 execute 'reset role';
end $$;
rollback;
SQL
# Existing security grants, transactional lifecycle and revocation regressions on restored schema.
psql -X -v ON_ERROR_STOP=1 -d "$restore_db" -f supabase/tests/live_session_boundary_regression.sql
psql -X -v ON_ERROR_STOP=1 -d "$restore_db" -f supabase/tests/live_session_revocation_regression.sql
echo "PASS: independent archive restored; schema, grants, table data, sequences and restored functional boundaries match (elapsed ${SECONDS}s)"

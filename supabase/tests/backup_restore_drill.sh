#!/usr/bin/env bash
# Offline CI drill. Never connect to Supabase or restore over an existing database.
set -euo pipefail
[[ "${PGHOST:-}" = localhost && "${PGPORT:-}" = 5432 && "${PGUSER:-}" = postgres && "${PGDATABASE:-}" = stepwise_hardened && "${GITHUB_ACTIONS:-}" = true ]] || { echo "Refusing non-disposable database"; exit 1; }
source_db=stepwise_backup_source
restore_db=stepwise_backup_restore
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export PGCONNECT_TIMEOUT=5
# Restoration is on an independently initialized PostgreSQL instance, not a database clone.
source_system=$(psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -c 'select system_identifier from pg_control_system()')
target_system=$(PGPORT=5433 psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -c 'select system_identifier from pg_control_system()')
[[ -n "$source_system" && -n "$target_system" && "$source_system" != "$target_system" ]] || { echo 'Refusing same or unknown restore cluster'; exit 1; }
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
insert into public.feedback_events(user_id,message) values ('bacc0000-0000-4000-8000-000000000001','Synthetic restore feedback');
insert into stepwise_usage.budget_windows(month_start,limit_microusd) values(date_trunc('month',now() at time zone 'UTC')::date,1000);
do $$
declare u uuid:='bacc0000-0000-4000-8000-000000000001'; k uuid:='bacc0000-0000-4000-8000-000000000041'; f bytea:=decode(repeat('bc',32),'hex');
begin
 if public.stepwise_transition_usage('reserve',u,k,'ai_message',f,100)->>'decision' is distinct from 'reserved' then raise exception 'synthetic reservation failed';end if;
end $$;
SQL
start=$SECONDS
pg_dump --format=custom --file="$tmp/backup.dump" "$source_db"
test -s "$tmp/backup.dump"
# Save comparison evidence before deleting the disposable source database.
pg_dump --schema-only "$source_db" | sed '/^\\restrict /d; /^\\unrestrict /d' > "$tmp/source.schema"
pg_dump --data-only --inserts "$source_db" | grep -E '^(INSERT INTO |SELECT pg_catalog.setval)' | LC_ALL=C sort > "$tmp/source.data"
test -s "$tmp/source.data"
(cd "$tmp" && sha256sum backup.dump > dump.sha256)
# Synthetic keys are generated on the disposable runner, never reused or uploaded.
mkdir -m 700 "$tmp/keyring" "$tmp/no-key" "$tmp/offsite" "$tmp/opened"
gpg --homedir "$tmp/keyring" --batch --pinentry-mode loopback --passphrase '' --quick-generate-key 'Synthetic StepWise recovery <synthetic@example.invalid>' default default 1d
fingerprint=$(gpg --homedir "$tmp/keyring" --batch --with-colons --list-keys | awk -F: '$1=="fpr"{print $10;exit}')
[[ "$fingerprint" =~ ^[A-F0-9]{40}$ ]]
# Seal the dump and checksum together. No plaintext backup or key is uploaded.
tar -C "$tmp" -cf "$tmp/bundle.tar" backup.dump dump.sha256
gpg --homedir "$tmp/keyring" --batch --trust-model always --recipient "$fingerprint" --output "$tmp/offsite/bundle.tar.gpg" --encrypt "$tmp/bundle.tar"
test -s "$tmp/offsite/bundle.tar.gpg"
rm "$tmp/backup.dump" "$tmp/bundle.tar" "$tmp/dump.sha256"
# Deliberate corruption and unavailable key must fail before any restore.
if gpg --homedir "$tmp/no-key" --batch --output "$tmp/no-key.tar" --decrypt "$tmp/offsite/bundle.tar.gpg" > /dev/null 2>&1; then echo 'FAIL: missing-key decryption succeeded'; exit 1; fi
python3 - "$tmp/offsite/bundle.tar.gpg" "$tmp/corrupt.gpg" <<'PY'
import pathlib, sys
data=bytearray(pathlib.Path(sys.argv[1]).read_bytes())
data[-8] ^= 1
pathlib.Path(sys.argv[2]).write_bytes(data)
PY
if gpg --homedir "$tmp/keyring" --batch --output "$tmp/corrupt.tar" --decrypt "$tmp/corrupt.gpg" > /dev/null 2>&1; then echo 'FAIL: corrupted backup accepted'; exit 1; fi
rm -f "$tmp/no-key.tar" "$tmp/corrupt.tar" "$tmp/corrupt.gpg"
echo "PASS: encrypted archive rejects missing key and tampering"
# Destruction is limited to the exact CI-only synthetic clone on port 5432.
dropdb "$source_db"
[[ "$(psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -c "select count(*) from pg_database where datname='stepwise_backup_source'")" = 0 ]]
gpg --homedir "$tmp/keyring" --batch --output "$tmp/opened/bundle.tar" --decrypt "$tmp/offsite/bundle.tar.gpg"
# Only known members from our own synthetic archive.
tar -C "$tmp/opened" -xf "$tmp/opened/bundle.tar" backup.dump dump.sha256
(cd "$tmp/opened" && sha256sum -c dump.sha256)
pg_restore --list "$tmp/opened/backup.dump" > "$tmp/archive.toc"
test -s "$tmp/archive.toc"
# The restore cluster has only its own default roles. Recreate the known
# disposable fixture roles; pg_dump itself never backs up cluster-wide roles.
export PGPORT=5433
psql -X -v ON_ERROR_STOP=1 -d postgres <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
SQL
createdb -T template0 "$restore_db"
pg_restore --single-transaction --exit-on-error --clean --if-exists --dbname="$restore_db" "$tmp/opened/backup.dump"
pg_dump --schema-only "$restore_db" | sed '/^\\restrict /d; /^\\unrestrict /d' > "$tmp/restore.schema"
pg_dump --data-only --inserts "$restore_db" | grep -E '^(INSERT INTO |SELECT pg_catalog.setval)' | LC_ALL=C sort > "$tmp/restore.data"
cmp "$tmp/source.schema" "$tmp/restore.schema"
cmp "$tmp/source.data" "$tmp/restore.data"
echo "PASS: separate PostgreSQL cluster restored after source deletion; encrypted archive checksum, schema, grants and data match"
psql -X -v ON_ERROR_STOP=1 -d "$restore_db" <<'SQL'
begin;
do $$
declare u uuid:='bacc0000-0000-4000-8000-000000000001'; s uuid:='bacc0000-0000-4000-8000-000000000011'; a uuid:='bacc0000-0000-4000-8000-000000000021'; b uuid:='bacc0000-0000-4000-8000-000000000022'; l uuid:='bacc0000-0000-4000-8000-000000000031';
begin
 if current_database()<>'stepwise_backup_restore' then raise exception 'unexpected database'; end if;
 if (select count(*) from public.assignments where id in(a,b))<>2 then raise exception 'fixture data missing';end if;
 if not exists(select from stepwise_usage.usage_events where user_id=u and status='reserved' and estimated_microusd=100)
 or not exists(select from stepwise_usage.budget_windows where month_start=date_trunc('month',now() at time zone 'UTC')::date and reserved_microusd=100)
 or exists(select from stepwise_usage.ai_dispatch_control where enabled or guest_enabled)
 or not exists(select from public.feedback_events where user_id=u and message='Synthetic restore feedback') then raise exception 'restored financial/privacy state mismatch';end if;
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
psql -X -v ON_ERROR_STOP=1 -d "$restore_db" -f supabase/tests/restricted_table_regression.sql
echo "PASS: independent encrypted archive restored; schema, grants, table data, sequences, held reservation, disabled paid gates and restored functional boundaries match (elapsed ${SECONDS}s)"

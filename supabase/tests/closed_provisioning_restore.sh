#!/usr/bin/env bash
set -euo pipefail
[[ "${PGHOST:-}" = localhost && "${PGPORT:-}" = 5432 && "${PGDATABASE:-}" = stepwise_eligibility && "${GITHUB_ACTIONS:-}" = true ]] || exit 1
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
source_id=$(psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -c 'select system_identifier from pg_control_system()')
target_id=$(PGPORT=5433 psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -c 'select system_identifier from pg_control_system()')
[[ -n "$source_id" && -n "$target_id" && "$source_id" != "$target_id" ]] || exit 1
# Synthetic CI-only encryption key; no hosted backup or key is accessed.
openssl rand -hex 32 >"$tmp/key"
pg_dump --format=custom "$PGDATABASE" | gpg --batch --yes --pinentry-mode loopback --passphrase-file "$tmp/key" --symmetric --cipher-algo AES256 --output "$tmp/dump.gpg"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$tmp/key" --output "$tmp/dump" --decrypt "$tmp/dump.gpg"
pg_dump --schema-only --no-owner "$PGDATABASE" | sed '/^\\restrict /d; /^\\unrestrict /d' >"$tmp/source.schema"
pg_dump --data-only --inserts "$PGDATABASE" | grep -E '^(INSERT INTO |SELECT pg_catalog.setval)' | LC_ALL=C sort >"$tmp/source.data"
# Earlier recovery drill already creates three synthetic roles on target.
PGPORT=5433 psql -X -v ON_ERROR_STOP=1 -d postgres <<'SQL'
SELECT 'CREATE ROLE supabase_auth_admin NOLOGIN' WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='supabase_auth_admin')
\gexec
SQL
PGPORT=5433 createdb -T template0 stepwise_provision_restore
PGPORT=5433 pg_restore --single-transaction --exit-on-error --clean --if-exists --dbname=stepwise_provision_restore "$tmp/dump"
PGPORT=5433 pg_dump --schema-only --no-owner stepwise_provision_restore | sed '/^\\restrict /d; /^\\unrestrict /d' >"$tmp/restored.schema"
PGPORT=5433 pg_dump --data-only --inserts stepwise_provision_restore | grep -E '^(INSERT INTO |SELECT pg_catalog.setval)' | LC_ALL=C sort >"$tmp/restored.data"
cmp "$tmp/source.schema" "$tmp/restored.schema"
cmp "$tmp/source.data" "$tmp/restored.data"
PGPORT=5433 psql -X -v ON_ERROR_STOP=1 -d stepwise_provision_restore -f supabase/tests/closed_provisioning_regression.sql
PGPORT=5433 psql -X -v ON_ERROR_STOP=1 -d stepwise_provision_restore -f supabase/tests/enrollment_lifecycle_regression.sql
PGPORT=5433 psql -X -v ON_ERROR_STOP=1 -d stepwise_provision_restore -f supabase/tests/auth_operation_regression.sql
echo 'PASS: encrypted latest-schema backup independently restored; schema, data, ACL and provisioning regression match'

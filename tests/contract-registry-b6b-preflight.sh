#!/usr/bin/env bash
# CI-only disposable PostgreSQL, never a hosted database.
set -euo pipefail
test "$PGHOST" = 127.0.0.1
test "$PGUSER" = postgres
test "$PGDATABASE" = akatsuki_a2b_fixture
psql -X -v ON_ERROR_STOP=1 -d postgres -c 'create database akatsuki_b6b_fixture'
export PGDATABASE=akatsuki_b6b_fixture
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to anon,authenticated;
SQL
probe() {
  psql -X -qAt -v ON_ERROR_STOP=1 -f docs/contract-registry-b6b-preflight.sql
}
probe | jq -e '.catalog_checks_pass and .checks.read_only and (.checks.ledger_present|not) and (.installation_authorized|not)' >/dev/null
echo 'PASS B6B clean catalog (still NO-GO without approval)'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create type public.akatsuki_contract_collision as enum ('fixture');
SQL
probe | jq -e '(.catalog_checks_pass|not) and (.checks.collision_count>0) and any(.collision_objects[]; .kind=="type")' >/dev/null
psql -X -v ON_ERROR_STOP=1 -c 'drop type public.akatsuki_contract_collision'
echo 'PASS B6B reserved-name collision denied'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create role b6b_fixture_parent nologin;
grant b6b_fixture_parent to authenticated;
alter default privileges grant select on tables to b6b_fixture_parent;
SQL
probe | jq -e '(.catalog_checks_pass|not) and (.checks.browser_default_grants_ok|not) and .other_default_grants_require_review' >/dev/null
psql -X -v ON_ERROR_STOP=1 <<'SQL'
alter default privileges revoke select on tables from b6b_fixture_parent;
revoke b6b_fixture_parent from authenticated;
drop role b6b_fixture_parent;
grant create on schema public to anon;
SQL
probe | jq -e '(.catalog_checks_pass|not) and (.checks.browser_roles_ok|not)' >/dev/null
psql -X -v ON_ERROR_STOP=1 -c 'revoke create on schema public from anon'
echo 'PASS B6B inherited default grant and schema CREATE denied'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text primary key);
insert into supabase_migrations.schema_migrations values ('20261115073011'),('20260101000000');
SQL
probe | jq -e '.checks.ledger_present and .migration_history_requires_review and (.installation_authorized|not)' >/dev/null
psql -X -qAt -v ON_ERROR_STOP=1 -f docs/contract-registry-b6b-ledger.sql |
  jq -e '.read_only and .match_count==1 and .matching_versions==["20261115073011"] and (.installation_authorized|not)' >/dev/null
echo 'PASS B6B ledger match identified without inspecting statements'
psql -X -qAt -v ON_ERROR_STOP=1 -d akatsuki_b6a_fixture -f docs/contract-registry-b6b-preflight.sql |
  jq -e '(.catalog_checks_pass|not) and (.checks.collision_count>=19) and (.installation_authorized|not)' >/dev/null
echo 'PASS B6B installed registry cannot qualify as fresh target'

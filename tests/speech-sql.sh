#!/usr/bin/env bash
# R086 speech meter on a disposable database: apply twice, check rules, then race it.
# Uses PGHOST / PGPORT / PGUSER / PGPASSWORD.  Creates and drops its own database and expects no Supabase roles yet.
set -euo pipefail
cd "$(dirname "$0")/.."
db=akatsuki_speech_fixture
q() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "create database $db"
trap 'psql -X -q -d postgres -c "drop database if exists $db with (force)"' EXIT
# Roles are shared by the whole server: skip the ones another suite already made.
sed -E 's/create role (\w+) ([^;]*);/do $r$ begin create role \1 \2; exception when duplicate_object then null; end $r$;/g' tests/fixtures/speech-base.sql | q -f -
# The real clip queue, taken from the file that made it.
sed -n '/^create table if not exists akatsuki_audio /,/akatsuki_audio_settle() to service_role;/p' sql/akatsuki_card_scriptura_R019.sql | q -f -
q -f sql/akatsuki_speech_R086.sql
q -f sql/akatsuki_speech_R086.sql        # running it again is safe
q -f tests/speech.sql >/dev/null

# 40 requests of 1,000 at once with room for 10: exactly 10 may pass.
q -c "delete from akatsuki_speech_usage; update akatsuki_speech_limits set cap = 10000 where scope = 'total' and meter = 'tts'"
pids=()
for _ in $(seq 40); do
  q -c "select akatsuki_speech_take('00000000-0000-4000-8000-000000000001','catalyst','00000000-0000-4000-8000-000000000001','tts',1000,'race')" >/dev/null & pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
used=$(q -At -c "select count(*) || ' ' || sum(units) from akatsuki_speech_usage")
[[ "$used" == "10 10000" ]] || { echo "FAIL race: $used"; exit 1; }
# Changed caps survive another run of the file.
q -f sql/akatsuki_speech_R086.sql
[[ $(q -At -c "select cap from akatsuki_speech_limits where scope='total' and meter='tts'") == 10000 ]] || { echo 'FAIL caps were reset'; exit 1; }
echo 'PASS 40 requests at once: exactly 10 accepted, cap held'

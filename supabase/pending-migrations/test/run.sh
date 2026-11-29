#!/usr/bin/env bash
# Throwaway local Postgres: proves the pending migrations without touching the shared database.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
D=$(mktemp -d); trap 'pg_ctl -D "$D/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
initdb -D "$D/data" -U postgres >/dev/null
pg_ctl -D "$D/data" -o "-k $D -c listen_addresses=''" -l "$D/log" start >/dev/null
fresh() { psql -h "$D" -U postgres -d postgres -q -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1"; }
V1=$HERE/../20261129180000_music_by_function.sql
V2=$HERE/../20261129190000_music_multi_track.sql

echo "== v1 (single rule) =="
fresh v1; P="psql -h $D -U postgres -d v1 -v ON_ERROR_STOP=1 -q"
$P -f "$HERE/stubs.sql"; $P -f "$V1"; $P -f "$HERE/cases.sql" 2>&1
$P -c "UPDATE music_rules SET enabled=true; INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source) VALUES ('race',300,1,'double_click','dev300','gateway:dev300');"
for i in $(seq 8); do $P -tAc "SELECT music_enqueue_from_event('race')->>'result'" & done; wait
echo "orders for race event: $($P -tAc "SELECT count(*) FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='race'")"
for i in 1 2; do $P -tAc "SELECT coalesce(music_claim_order('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx')->'order'->>'id','none')" & done; wait
echo "claimed race orders: $($P -tAc "SELECT count(*) FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='race' AND status='claimed'")"

echo "== v2 (library + many rules), applied on top of a v1 database with a saved rule =="
fresh v2; P="psql -h $D -U postgres -d v2 -v ON_ERROR_STOP=1 -q"
$P -f "$HERE/stubs.sql"; $P -f "$V1"; $P -f "$HERE/legacy_v1_rule.sql"; $P -f "$V2"; $P -f "$HERE/cases_v2.sql" 2>&1
$P -c "INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source) VALUES ('race2',300,3,'single_click','dev300','gateway:dev300');"
for i in $(seq 8); do $P -tAc "SELECT music_enqueue_from_event('race2')->>'result'" & done; wait
echo "orders for parallel red-button retries: $($P -tAc "SELECT count(*) FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='race2'")"

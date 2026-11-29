#!/usr/bin/env bash
# Throwaway local Postgres: proves the pending migration without touching the shared database.
set -euo pipefail
D=$(mktemp -d); trap 'pg_ctl -D "$D/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
HERE=$(cd "$(dirname "$0")" && pwd)
initdb -D "$D/data" -U postgres >/dev/null
pg_ctl -D "$D/data" -o "-k $D -c listen_addresses=''" -l "$D/log" start >/dev/null
P="psql -h $D -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$P -f "$HERE/stubs.sql"
$P -f "$HERE/../20261129180000_music_by_function.sql"
$P -f "$HERE/cases.sql" 2>&1
# Concurrency: same event enqueued by 8 parallel retries -> exactly one order
$P -c "UPDATE music_rules SET enabled=true; INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source) VALUES ('race',300,1,'double_click','dev300','gateway:dev300');"
for i in $(seq 8); do $P -tAc "SELECT music_enqueue_from_event('race')->>'result'" & done; wait
echo "orders for race event: $($P -tAc "SELECT count(*) FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='race'")"
# Two tabs of the same screen claim at once -> exactly one gets it
for i in 1 2; do $P -tAc "SELECT coalesce(music_claim_order('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx')->'order'->>'id','none')" & done; wait
echo "claimed race orders: $($P -tAc "SELECT count(*) FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='race' AND status='claimed'")"

\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ev(k text, t int, b int, c text, dev text, src text DEFAULT NULL, env app_env DEFAULT 'production', age interval DEFAULT '0') RETURNS text LANGUAGE sql AS $$
  INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source,environment,received_at,result)
  VALUES (k,t,b,c,dev,coalesce(src,'gateway:'||dev),env,now()-age,'ignored_unmapped_button') ON CONFLICT DO NOTHING;
  SELECT music_enqueue_from_event(k)->>'result';
$$;
CREATE OR REPLACE FUNCTION pg_temp.eq(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL %: got % want %', label, got, want; END IF;
RAISE NOTICE 'PASS %: %', label, got; END $$;

-- Rule: table 300, disabled first
INSERT INTO music_rules (id, environment, enabled, table_number, track_path, track_name, duration_seconds, target_screen_id)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001','production',false,300,'rules/a/v1.mp3','show.mp3',20,'11111111-1111-1111-1111-111111111111');
SELECT pg_temp.eq('regla apagada no genera', pg_temp.ev('e-off',300,1,'double_click','dev300'), 'no_active_rule');
UPDATE music_rules SET enabled = true;
SELECT pg_temp.eq('boton1 doble genera', pg_temp.ev('e1',300,1,'double_click','dev300'), 'order_created');
SELECT pg_temp.eq('reintento no duplica', music_enqueue_from_event('e1')->>'result', 'duplicate');
SELECT pg_temp.eq('boton1 sencillo no', pg_temp.ev('e2',300,1,'single_click','dev300'), 'not_trigger');
SELECT pg_temp.eq('boton2 doble no', pg_temp.ev('e3',300,2,'double_click','dev300'), 'not_trigger');
SELECT pg_temp.eq('boton3 no', pg_temp.ev('e4',300,3,'single_click','dev300'), 'not_trigger');
SELECT pg_temp.eq('boton4 no', pg_temp.ev('e5',300,4,'double_click','dev300'), 'not_trigger');
SELECT pg_temp.eq('otra mesa no', pg_temp.ev('e6',500,1,'double_click','dev500'), 'no_active_rule');
SELECT pg_temp.eq('dispositivo desconocido no', pg_temp.ev('e7',0,1,'double_click','devXX'), 'unknown_device');
SELECT pg_temp.eq('no fisico (demo/remote) no', pg_temp.ev('e8',300,1,'double_click','dev300','remote_panel'), 'not_physical');
SELECT pg_temp.eq('otro entorno no', pg_temp.ev('e9',300,1,'double_click','dev300',NULL,'demo'), 'no_active_rule');
SELECT pg_temp.eq('una sola orden', (SELECT count(*)::text FROM music_orders), '1');

-- unique active rule per env/table/trigger
DO $$ BEGIN
  INSERT INTO music_rules (enabled, table_number, track_path, duration_seconds, target_screen_id)
  VALUES (true,300,'x.mp3',5,'11111111-1111-1111-1111-111111111111');
  RAISE EXCEPTION 'FAIL segunda regla activa aceptada';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS segunda regla activa rechazada'; END $$;
DO $$ BEGIN
  INSERT INTO music_rules (enabled, table_number, duration_seconds) VALUES (true,100,5);
  RAISE EXCEPTION 'FAIL regla incompleta habilitada';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS regla incompleta no se habilita'; END $$;
DO $$ BEGIN
  INSERT INTO music_rules (table_number, duration_seconds) VALUES (100,0);
  RAISE EXCEPTION 'FAIL duracion 0';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS duracion 0 rechazada'; END $$;

-- Claims
SELECT pg_temp.eq('pantalla distinta no recibe', (music_claim_order('22222222-2222-2222-2222-222222222222','token-otra-xxxxxxxxxxx')->'order')::text, 'null');
SELECT pg_temp.eq('token invalido rechazado', music_claim_order('11111111-1111-1111-1111-111111111111','wrong-token-xxxxxxxx')->>'error', 'invalid_device');
SELECT pg_temp.eq('pantalla correcta reclama', music_claim_order('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx')->'order'->>'duration_seconds', '20');
SELECT pg_temp.eq('no se reclama dos veces (reconexion)', (music_claim_order('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx')->'order')::text, 'null');
SELECT pg_temp.eq('otra pantalla no reporta', music_report('22222222-2222-2222-2222-222222222222','token-otra-xxxxxxxxxxx',(SELECT id FROM music_orders LIMIT 1),'started')->>'error', 'not_found');
SELECT pg_temp.eq('reporta comenzo', music_report('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx',(SELECT id FROM music_orders LIMIT 1),'started')->>'ok', 'true');
SELECT pg_temp.eq('reporta termino', music_report('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx',(SELECT id FROM music_orders LIMIT 1),'finished','limit_20s')->>'ok', 'true');

-- Interruption between ingest and enqueue: the event is persisted, enqueue never ran.
-- The bridge redelivery (same event_id) completes it exactly once.
INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source)
VALUES ('e-crash',300,1,'double_click','dev300','gateway:dev300');
SELECT pg_temp.eq('reintento tras corte crea orden', music_enqueue_from_event('e-crash')->>'result', 'order_created');
SELECT pg_temp.eq('segundo reintento no duplica', music_enqueue_from_event('e-crash')->>'result', 'duplicate');
SELECT pg_temp.eq('exactamente una orden tras corte', (SELECT count(*)::text FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='e-crash'), '1');
UPDATE music_orders SET status='finished' WHERE button_event_id=(SELECT id FROM button_events WHERE idempotency_key='e-crash');

-- Expiry: a retry arriving 11 s after the original press creates nothing
SELECT pg_temp.eq('reintento tras vencer no crea orden', pg_temp.ev('e-old',300,1,'double_click','dev300',NULL,'production','11 seconds'), 'expired');
SELECT pg_temp.eq('sin orden para evento vencido', (SELECT count(*)::text FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='e-old'), '0');
SELECT pg_temp.eq('segundo reintento vencido tampoco', music_enqueue_from_event('e-old')->>'result', 'expired');
-- Order created in time but not claimed within 10 s is expired at claim, never played
SELECT pg_temp.eq('orden a tiempo', pg_temp.ev('e-late',300,1,'double_click','dev300'), 'order_created');
UPDATE music_orders SET expires_at = now() - interval '1 second' WHERE button_event_id = (SELECT id FROM button_events WHERE idempotency_key='e-late');
SELECT pg_temp.eq('vencida no se entrega', (music_claim_order('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx')->'order')::text, 'null');
SELECT pg_temp.eq('vencida registrada', (SELECT status FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='e-late'), 'expired');
-- No retroactivity: event before the rule was (re)enabled
INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source,received_at)
VALUES ('e-before',300,1,'double_click','dev300','gateway:dev300', now() - interval '2 seconds');
UPDATE music_rules SET duration_seconds = 25;
SELECT pg_temp.eq('regla posterior al evento no aplica', music_enqueue_from_event('e-before')->>'result', 'rule_newer_than_event');

SELECT pg_temp.eq('heartbeat designada', music_screen_heartbeat('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx','ready')->>'designated', 'true');
SELECT pg_temp.eq('heartbeat no designada', music_screen_heartbeat('22222222-2222-2222-2222-222222222222','token-otra-xxxxxxxxxxx','ready')->>'designated', 'false');
SELECT pg_temp.eq('anon no puede encolar', (SELECT has_function_privilege('anon','public.music_enqueue_from_event(text)','execute')::text), 'false');
SELECT event, count(*) FROM music_playback_log GROUP BY 1 ORDER BY 1;

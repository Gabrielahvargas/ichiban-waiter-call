\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ev(k text, t int, b int, c text, dev text, age interval DEFAULT '0') RETURNS text LANGUAGE sql AS $$
  INSERT INTO button_events (idempotency_key,table_number,button,click_type,device_id,source,received_at,result)
  VALUES (k,t,b,c,dev,'gateway:'||dev,now()-age,'x') ON CONFLICT DO NOTHING;
  SELECT music_enqueue_from_event(k)->>'result';
$$;
CREATE OR REPLACE FUNCTION pg_temp.eq(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL %: got % want %', label, got, want; END IF;
RAISE NOTICE 'PASS %: %', label, got; END $$;
CREATE OR REPLACE FUNCTION pg_temp.ord(k text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(o.track_name||'/'||o.duration_seconds||'s/b'||o.button||'/'||o.gesture, ',')
    FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key=k $$;

-- v1 config preserved
SELECT pg_temp.eq('v1 regla conservada como boton1 doble', (SELECT button||'/'||gesture FROM music_rules WHERE id='aaaaaaaa-0000-0000-0000-0000000000a1'), '1/double_click');
SELECT pg_temp.eq('v1 cancion pasa a biblioteca', (SELECT t.file_name||'/'||t.duration_seconds FROM music_rules r JOIN music_tracks t ON t.id=r.track_id WHERE r.id='aaaaaaaa-0000-0000-0000-0000000000a1'), 'legacy.mp3/30');
SELECT pg_temp.eq('v1 sigue apagada', (SELECT enabled::text FROM music_rules WHERE id='aaaaaaaa-0000-0000-0000-0000000000a1'), 'false');

-- Library: two songs
INSERT INTO music_tracks (id, storage_path, file_name, duration_seconds) VALUES
 ('7a000000-0000-0000-0000-00000000000a','tracks/1-a/song-a.mp3','song-a.mp3',4.0),
 ('7b000000-0000-0000-0000-00000000000b','tracks/2-b/song-b.mp3','song-b.mp3',6.0);
-- A -> button 1 double (3 s); B -> button 2 simple (2 s); same table 300; disabled by default
INSERT INTO music_rules (id, table_number, button, gesture, track_id, duration_seconds, target_screen_id) VALUES
 ('a1000000-0000-0000-0000-000000000001',300,1,'double_click','7a000000-0000-0000-0000-00000000000a',3,'11111111-1111-1111-1111-111111111111'),
 ('b2000000-0000-0000-0000-000000000002',300,2,'single_click','7b000000-0000-0000-0000-00000000000b',2,'11111111-1111-1111-1111-111111111111');
SELECT pg_temp.eq('apagadas por defecto', (SELECT count(*)::text FROM music_rules WHERE enabled), '0');
SELECT pg_temp.eq('apagada no genera', pg_temp.ev('off1',300,1,'double_click','dev300'), 'no_active_rule');
UPDATE music_rules SET enabled=true, updated_at=now()-interval '1 minute' WHERE table_number=300;

SELECT pg_temp.eq('b1 doble -> A', pg_temp.ev('a1',300,1,'double_click','dev300'), 'order_created');
SELECT pg_temp.eq('orden A con su duracion', pg_temp.ord('a1'), 'song-a.mp3/3s/b1/double_click');
SELECT pg_temp.eq('b2 simple -> B', pg_temp.ev('b1',300,2,'single_click','dev300'), 'order_created');
SELECT pg_temp.eq('orden B con su duracion', pg_temp.ord('b1'), 'song-b.mp3/2s/b2/single_click');
SELECT pg_temp.eq('b1 simple (gesto equivocado) no', pg_temp.ev('w1',300,1,'single_click','dev300'), 'no_active_rule');
SELECT pg_temp.eq('b2 doble (gesto equivocado) no', pg_temp.ev('w2',300,2,'double_click','dev300'), 'no_active_rule');
SELECT pg_temp.eq('long_click nunca', pg_temp.ev('w3',300,1,'long_click','dev300'), 'not_trigger');
SELECT pg_temp.eq('sin cruce: a1 solo 1 orden', (SELECT count(*)::text FROM music_orders o JOIN button_events b ON b.id=o.button_event_id WHERE b.idempotency_key='a1'), '1');
SELECT pg_temp.eq('duplicado A', music_enqueue_from_event('a1')->>'result', 'duplicate');
SELECT pg_temp.eq('duplicado B', music_enqueue_from_event('b1')->>'result', 'duplicate');
SELECT pg_temp.eq('otra mesa no', pg_temp.ev('o1',500,1,'double_click','dev500'), 'no_active_rule');

-- same song on several buttons
INSERT INTO music_rules (table_number, button, gesture, track_id, duration_seconds, target_screen_id, enabled, updated_at)
VALUES (500,1,'double_click','7a000000-0000-0000-0000-00000000000a',5,'11111111-1111-1111-1111-111111111111',true, now()-interval '1 minute');
SELECT pg_temp.eq('misma cancion en otra regla', pg_temp.ev('s1',500,1,'double_click','dev500'), 'order_created');
SELECT pg_temp.eq('misma cancion, duracion propia', pg_temp.ord('s1'), 'song-a.mp3/5s/b1/double_click');

-- uniqueness env+mesa+button+gesture
DO $$ BEGIN
  INSERT INTO music_rules (table_number, button, gesture, duration_seconds) VALUES (300,1,'double_click',9);
  RAISE EXCEPTION 'FAIL regla duplicada aceptada';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS regla duplicada mesa+boton+gesto rechazada'; END $$;
INSERT INTO music_rules (table_number, button, gesture, duration_seconds) VALUES (300,1,'single_click',9);
SELECT pg_temp.eq('mismo boton otro gesto permitido', (SELECT count(*)::text FROM music_rules WHERE table_number=300 AND button=1), '2');
DO $$ BEGIN
  INSERT INTO music_rules (table_number, button, gesture, duration_seconds) VALUES (300,5,'single_click',9);
  RAISE EXCEPTION 'FAIL boton 5';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS boton 5 rechazado'; END $$;
DO $$ BEGIN
  INSERT INTO music_rules (table_number, button, gesture, duration_seconds) VALUES (300,3,'long_click',9);
  RAISE EXCEPTION 'FAIL gesto largo';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS gesto long rechazado'; END $$;
DO $$ BEGIN
  INSERT INTO music_rules (table_number, button, gesture, duration_seconds, enabled) VALUES (300,3,'double_click',9,true);
  RAISE EXCEPTION 'FAIL habilitada sin cancion';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS no se habilita sin cancion/pantalla'; END $$;

-- referenced song cannot be deleted
DO $$ BEGIN
  DELETE FROM music_tracks WHERE id='7a000000-0000-0000-0000-00000000000a';
  RAISE EXCEPTION 'FAIL cancion en uso borrada';
EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'PASS cancion en uso no se borra'; END $$;

-- edit rule B only; A untouched, snapshot of old order kept
UPDATE music_rules SET duration_seconds=7, track_id='7a000000-0000-0000-0000-00000000000a', updated_at=now()-interval '30 seconds' WHERE id='b2000000-0000-0000-0000-000000000002';
SELECT pg_temp.eq('editar B no toca A', (SELECT duration_seconds||'/'||track_id FROM music_rules WHERE id='a1000000-0000-0000-0000-000000000001'), '3/7a000000-0000-0000-0000-00000000000a');
SELECT pg_temp.eq('orden vieja de B conserva instantanea', pg_temp.ord('b1'), 'song-b.mp3/2s/b2/single_click');
SELECT pg_temp.eq('B editada usa nueva config', pg_temp.ev('b2',300,2,'single_click','dev300'), 'order_created');
SELECT pg_temp.eq('B nueva instantanea', pg_temp.ord('b2'), 'song-a.mp3/7s/b2/single_click');
-- disable A, B keeps working
UPDATE music_rules SET enabled=false WHERE id='a1000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq('A apagada', pg_temp.ev('a2',300,1,'double_click','dev300'), 'no_active_rule');
SELECT pg_temp.eq('B sigue', pg_temp.ev('b3',300,2,'single_click','dev300'), 'order_created');
-- remove A rule: others stay
DELETE FROM music_rules WHERE id='a1000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq('quitar A deja las demas', (SELECT count(*)::text FROM music_rules WHERE table_number IN (300,500) AND track_id IS NOT NULL), '2');
SELECT pg_temp.eq('ordenes pasadas de A se conservan', pg_temp.ord('a1'), 'song-a.mp3/3s/b1/double_click');

-- buttons 3 and 4 with rules (red/green): music only, retry safe
INSERT INTO music_rules (table_number, button, gesture, track_id, duration_seconds, target_screen_id, enabled, updated_at) VALUES
 (300,3,'single_click','7b000000-0000-0000-0000-00000000000b',4,'11111111-1111-1111-1111-111111111111',true, now()-interval '1 minute'),
 (300,4,'double_click','7a000000-0000-0000-0000-00000000000a',2,'11111111-1111-1111-1111-111111111111',true, now()-interval '1 minute');
SELECT pg_temp.eq('rojo con regla', pg_temp.ev('r1',300,3,'single_click','dev300'), 'order_created');
SELECT pg_temp.eq('rojo reintento', music_enqueue_from_event('r1')->>'result', 'duplicate');
SELECT pg_temp.eq('verde doble con regla', pg_temp.ev('g1',300,4,'double_click','dev300'), 'order_created');
SELECT pg_temp.eq('verde simple sin regla', pg_temp.ev('g2',300,4,'single_click','dev300'), 'no_active_rule');
SELECT pg_temp.eq('enqueue no toca otras tablas', (SELECT count(*)::text FROM button_events WHERE result <> 'x'), '0');

-- screen auth / claim: only the designated screen with a valid token
SELECT pg_temp.eq('token invalido', music_claim_order('11111111-1111-1111-1111-111111111111','bad-token-xxxxxxxxxxx')->>'error', 'invalid_device');
SELECT pg_temp.eq('otra pantalla nada', (music_claim_order('22222222-2222-2222-2222-222222222222','token-otra-xxxxxxxxxxx')->'order')::text, 'null');
SELECT pg_temp.eq('pantalla reclama primero A (3 s)', (music_claim_order('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx')->'order'->>'duration_seconds'), '3');
SELECT pg_temp.eq('heartbeat designada', music_screen_heartbeat('11111111-1111-1111-1111-111111111111','token-ichiban-xxxxxxxx','ready')->>'designated', 'true');
SELECT pg_temp.eq('heartbeat no designada', music_screen_heartbeat('22222222-2222-2222-2222-222222222222','token-otra-xxxxxxxxxxx','ready')->>'designated', 'false');

-- "Música por función" v2: song library + many rules (button 1-4 x simple/double).
-- NOT APPLIED. Runs after 20261129180000_music_by_function.sql. Additive: the v1
-- single rule (if any) is converted into a library track + a button-1-double rule.
-- The private bucket 'show-music' is created with the storage tool, not SQL.

CREATE TABLE public.music_tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment public.app_env NOT NULL DEFAULT 'production',
  storage_path text NOT NULL UNIQUE CHECK (storage_path ~ '^(rules|tracks)/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+\.mp3$'),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  duration_seconds numeric CHECK (duration_seconds IS NULL OR duration_seconds > 0),
  size_bytes integer CHECK (size_bytes IS NULL OR size_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.music_tracks TO authenticated;
GRANT ALL ON public.music_tracks TO service_role;
ALTER TABLE public.music_tracks ENABLE ROW LEVEL SECURITY;
CREATE POLICY music_tracks_admin ON public.music_tracks FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

ALTER TABLE public.music_rules
  ADD COLUMN track_id uuid REFERENCES public.music_tracks(id) ON DELETE RESTRICT,
  ADD COLUMN button integer CHECK (button BETWEEN 1 AND 4),
  ADD COLUMN gesture text CHECK (gesture IN ('single_click','double_click'));

-- Preserve v1 config: its track becomes a library song, its trigger becomes button 1 double.
INSERT INTO public.music_tracks (environment, storage_path, file_name, duration_seconds)
SELECT DISTINCT ON (track_path) environment, track_path, coalesce(track_name, 'track.mp3'), track_duration_seconds
  FROM public.music_rules WHERE track_path IS NOT NULL
ON CONFLICT (storage_path) DO NOTHING;
UPDATE public.music_rules r SET button = 1, gesture = 'double_click',
  track_id = (SELECT t.id FROM public.music_tracks t WHERE t.storage_path = r.track_path)
 WHERE r.button IS NULL;

ALTER TABLE public.music_rules ALTER COLUMN button SET NOT NULL, ALTER COLUMN gesture SET NOT NULL;
ALTER TABLE public.music_rules DROP CONSTRAINT music_rules_enabled_complete;
ALTER TABLE public.music_rules ADD CONSTRAINT music_rules_enabled_complete
  CHECK (NOT enabled OR (track_id IS NOT NULL AND target_screen_id IS NOT NULL));
ALTER TABLE public.music_rules DROP CONSTRAINT IF EXISTS music_rules_trigger_check;
ALTER TABLE public.music_rules ALTER COLUMN trigger DROP NOT NULL;
DROP INDEX public.music_rules_one_active;
CREATE UNIQUE INDEX music_rules_unique_slot
  ON public.music_rules (environment, table_number, button, gesture);
COMMENT ON COLUMN public.music_rules.trigger IS 'DEPRECATED: replaced by button + gesture';
COMMENT ON COLUMN public.music_rules.track_path IS 'DEPRECATED: replaced by track_id';
COMMENT ON COLUMN public.music_rules.track_name IS 'DEPRECATED: replaced by track_id';
COMMENT ON COLUMN public.music_rules.track_duration_seconds IS 'DEPRECATED: replaced by music_tracks.duration_seconds';

-- Orders snapshot the song and seconds at enqueue time (path/name/seconds already did).
ALTER TABLE public.music_orders ADD COLUMN track_id uuid, ADD COLUMN button integer, ADD COLUMN gesture text;
-- Removing a rule keeps its past orders (they carry their own snapshot).
ALTER TABLE public.music_orders ALTER COLUMN rule_id DROP NOT NULL;
ALTER TABLE public.music_orders DROP CONSTRAINT music_orders_rule_id_fkey;
ALTER TABLE public.music_orders ADD CONSTRAINT music_orders_rule_id_fkey
  FOREIGN KEY (rule_id) REFERENCES public.music_rules(id) ON DELETE SET NULL;

-- Outbox step for every mapped physical event (buttons 1-4). It only reads the
-- persisted event and writes music tables, never calls or lights, so a retry is
-- safe for red/green presses too. Exact raw gesture match.
CREATE OR REPLACE FUNCTION public.music_enqueue_from_event(p_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ev public.button_events%ROWTYPE;
  v_gesture text;
  v_rule public.music_rules%ROWTYPE;
  v_track public.music_tracks%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT * INTO v_ev FROM public.button_events WHERE idempotency_key = p_idempotency_key;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','no_event'); END IF;
  IF v_ev.source NOT LIKE 'gateway:%' THEN RETURN jsonb_build_object('result','not_physical'); END IF;
  IF v_ev.button NOT BETWEEN 1 AND 4 THEN RETURN jsonb_build_object('result','not_trigger'); END IF;
  v_gesture := CASE lower(coalesce(v_ev.click_type,''))
    WHEN 'single_click' THEN 'single_click' WHEN 'single' THEN 'single_click'
    WHEN 'double_click' THEN 'double_click' WHEN 'double' THEN 'double_click' END;
  IF v_gesture IS NULL THEN RETURN jsonb_build_object('result','not_trigger'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dining_tables dt
                 WHERE dt.table_number = v_ev.table_number
                   AND dt.button_device_external_id = v_ev.device_id) THEN
    RETURN jsonb_build_object('result','unknown_device');
  END IF;
  SELECT * INTO v_rule FROM public.music_rules
   WHERE enabled AND environment = v_ev.environment AND table_number = v_ev.table_number
     AND button = v_ev.button AND gesture = v_gesture AND target_kind = 'screen_local'
     AND target_screen_id IS NOT NULL AND track_id IS NOT NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','no_active_rule'); END IF;
  SELECT * INTO v_track FROM public.music_tracks WHERE id = v_rule.track_id;
  IF now() >= v_ev.received_at + interval '10 seconds' THEN
    IF NOT EXISTS (SELECT 1 FROM public.music_orders WHERE button_event_id = v_ev.id AND rule_id = v_rule.id) THEN
      INSERT INTO public.music_playback_log (screen_id, table_number, button_event_id, event, detail)
      VALUES (v_rule.target_screen_id, v_ev.table_number, v_ev.id, 'expired', 'enqueue_after_window');
    END IF;
    RETURN jsonb_build_object('result','expired');
  END IF;
  IF v_rule.updated_at > v_ev.received_at THEN RETURN jsonb_build_object('result','rule_newer_than_event'); END IF;

  INSERT INTO public.music_orders (environment, button_event_id, rule_id, target_kind, screen_id,
    table_number, track_path, track_name, duration_seconds, expires_at, track_id, button, gesture)
  VALUES (v_ev.environment, v_ev.id, v_rule.id, v_rule.target_kind, v_rule.target_screen_id,
    v_ev.table_number, v_track.storage_path, v_track.file_name, v_rule.duration_seconds,
    v_ev.received_at + interval '10 seconds', v_track.id, v_ev.button, v_gesture)
  ON CONFLICT (environment, button_event_id, rule_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('result','duplicate'); END IF;
  INSERT INTO public.music_playback_log (order_id, screen_id, table_number, button_event_id, event)
  VALUES (v_id, v_rule.target_screen_id, v_ev.table_number, v_ev.id, 'queued');
  RETURN jsonb_build_object('result','order_created','order_id',v_id);
END $$;
REVOKE ALL ON FUNCTION public.music_enqueue_from_event(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.music_enqueue_from_event(text) TO service_role;

-- Heartbeat name of the designated song now comes from the library.
CREATE OR REPLACE FUNCTION public.music_screen_heartbeat(p_screen_id uuid, p_device_token text,
  p_audio_state text, p_track_name text DEFAULT NULL, p_table_number integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_designated boolean;
BEGIN
  IF NOT public.music_screen_ok(p_screen_id, p_device_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_device');
  END IF;
  IF p_audio_state NOT IN ('locked','ready','playing','blocked','error') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state');
  END IF;
  INSERT INTO public.music_screen_status (screen_id, audio_state, track_name, table_number, updated_at)
  VALUES (p_screen_id, p_audio_state, p_track_name, p_table_number, now())
  ON CONFLICT (screen_id) DO UPDATE SET audio_state = EXCLUDED.audio_state,
    track_name = EXCLUDED.track_name, table_number = EXCLUDED.table_number, updated_at = now();
  UPDATE public.display_screens SET last_seen_at = now() WHERE id = p_screen_id;
  SELECT EXISTS (SELECT 1 FROM public.music_rules
   WHERE enabled AND target_kind = 'screen_local' AND target_screen_id = p_screen_id) INTO v_designated;
  RETURN jsonb_build_object('ok', true, 'designated', v_designated);
END $$;
GRANT EXECUTE ON FUNCTION public.music_screen_heartbeat(uuid, text, text, text, integer) TO anon, authenticated, service_role;

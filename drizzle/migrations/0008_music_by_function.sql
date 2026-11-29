-- Pilot "Música por función" (show music played by one paired screen).
-- NOT APPLIED: preview and production share one database. Apply only after the
-- owner authorises it (see supabase/pending-migrations/README.md).
-- The private bucket 'show-music' is created with the storage tool, not SQL.

CREATE TABLE public.music_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment public.app_env NOT NULL DEFAULT 'production',
  enabled boolean NOT NULL DEFAULT false,
  trigger text NOT NULL DEFAULT 'chef_button_double_click'
    CHECK (trigger IN ('chef_button_double_click')),
  table_number integer NOT NULL REFERENCES public.dining_tables(table_number),
  track_path text,
  track_name text,
  track_duration_seconds numeric CHECK (track_duration_seconds IS NULL OR track_duration_seconds > 0),
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 3600),
  target_kind text NOT NULL DEFAULT 'screen_local' CHECK (target_kind IN ('screen_local')),
  target_screen_id uuid REFERENCES public.display_screens(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT music_rules_enabled_complete
    CHECK (NOT enabled OR (track_path IS NOT NULL AND target_screen_id IS NOT NULL))
);
CREATE UNIQUE INDEX music_rules_one_active
  ON public.music_rules (environment, table_number, trigger) WHERE enabled;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.music_rules TO authenticated;
GRANT ALL ON public.music_rules TO service_role;
ALTER TABLE public.music_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY music_rules_admin ON public.music_rules FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER music_rules_touch BEFORE UPDATE ON public.music_rules
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE public.music_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment public.app_env NOT NULL,
  button_event_id uuid NOT NULL REFERENCES public.button_events(id),
  rule_id uuid NOT NULL REFERENCES public.music_rules(id),
  target_kind text NOT NULL DEFAULT 'screen_local',
  screen_id uuid NOT NULL REFERENCES public.display_screens(id) ON DELETE CASCADE,
  table_number integer NOT NULL,
  track_path text NOT NULL,
  track_name text,
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','claimed','started','finished','expired','busy','blocked','error')),
  claimed_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  detail text,
  CONSTRAINT music_orders_once UNIQUE (environment, button_event_id, rule_id)
);
CREATE INDEX music_orders_screen_pending ON public.music_orders (screen_id, status, created_at);
GRANT SELECT ON public.music_orders TO authenticated;
GRANT ALL ON public.music_orders TO service_role;
ALTER TABLE public.music_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY music_orders_admin_read ON public.music_orders FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.music_playback_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES public.music_orders(id) ON DELETE CASCADE,
  screen_id uuid,
  table_number integer,
  button_event_id uuid,
  event text NOT NULL,
  detail text,
  at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.music_playback_log TO authenticated;
GRANT ALL ON public.music_playback_log TO service_role;
ALTER TABLE public.music_playback_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY music_log_admin_read ON public.music_playback_log FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.music_screen_status (
  screen_id uuid PRIMARY KEY REFERENCES public.display_screens(id) ON DELETE CASCADE,
  audio_state text NOT NULL DEFAULT 'locked'
    CHECK (audio_state IN ('locked','ready','playing','blocked','error')),
  track_name text,
  table_number integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.music_screen_status TO authenticated;
GRANT ALL ON public.music_screen_status TO service_role;
ALTER TABLE public.music_screen_status ENABLE ROW LEVEL SECURITY;
CREATE POLICY music_status_admin_read ON public.music_screen_status FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Outbox step: button_events (already written by ingest_button_event) is the
-- durable source. Calling this again for the same event never duplicates.
CREATE OR REPLACE FUNCTION public.music_enqueue_from_event(p_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ev public.button_events%ROWTYPE;
  v_click text;
  v_rule public.music_rules%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT * INTO v_ev FROM public.button_events WHERE idempotency_key = p_idempotency_key;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','no_event'); END IF;
  IF v_ev.source NOT LIKE 'gateway:%' THEN RETURN jsonb_build_object('result','not_physical'); END IF;
  IF v_ev.button <> 1 THEN RETURN jsonb_build_object('result','not_trigger'); END IF;
  v_click := lower(coalesce(v_ev.click_type,''));
  IF v_click NOT IN ('double','double_click') THEN RETURN jsonb_build_object('result','not_trigger'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dining_tables dt
                 WHERE dt.table_number = v_ev.table_number
                   AND dt.button_device_external_id = v_ev.device_id) THEN
    RETURN jsonb_build_object('result','unknown_device');
  END IF;
  SELECT * INTO v_rule FROM public.music_rules
   WHERE enabled AND environment = v_ev.environment AND table_number = v_ev.table_number
     AND trigger = 'chef_button_double_click' AND target_kind = 'screen_local'
     AND target_screen_id IS NOT NULL AND track_path IS NOT NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','no_active_rule'); END IF;
  -- Delayed retries never create an order past the window, measured from the
  -- original persisted event time (not the retry time).
  IF now() >= v_ev.received_at + interval '10 seconds' THEN
    IF NOT EXISTS (SELECT 1 FROM public.music_orders WHERE button_event_id = v_ev.id AND rule_id = v_rule.id) THEN
      INSERT INTO public.music_playback_log (screen_id, table_number, button_event_id, event, detail)
      VALUES (v_rule.target_screen_id, v_ev.table_number, v_ev.id, 'expired', 'enqueue_after_window');
    END IF;
    RETURN jsonb_build_object('result','expired');
  END IF;
  -- No retroactivity: a rule enabled/changed after the press never applies to it.
  IF v_rule.updated_at > v_ev.received_at THEN RETURN jsonb_build_object('result','rule_newer_than_event'); END IF;

  INSERT INTO public.music_orders (environment, button_event_id, rule_id, target_kind, screen_id,
    table_number, track_path, track_name, duration_seconds, expires_at)
  VALUES (v_ev.environment, v_ev.id, v_rule.id, v_rule.target_kind, v_rule.target_screen_id,
    v_ev.table_number, v_rule.track_path, v_rule.track_name, v_rule.duration_seconds,
    v_ev.received_at + interval '10 seconds')
  ON CONFLICT (environment, button_event_id, rule_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('result','duplicate'); END IF;
  INSERT INTO public.music_playback_log (order_id, screen_id, table_number, button_event_id, event)
  VALUES (v_id, v_rule.target_screen_id, v_ev.table_number, v_ev.id, 'queued');
  RETURN jsonb_build_object('result','order_created','order_id',v_id);
END $$;

CREATE OR REPLACE FUNCTION public.music_screen_ok(p_screen_id uuid, p_device_token text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.display_screens
    WHERE id = p_screen_id AND device_token_hash IS NOT NULL
      AND device_token_hash = public.hash_token(p_device_token));
$$;

-- Heartbeat: reports audio state, says whether this screen is the designated player.
CREATE OR REPLACE FUNCTION public.music_screen_heartbeat(p_screen_id uuid, p_device_token text,
  p_audio_state text, p_track_name text DEFAULT NULL, p_table_number integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_rule public.music_rules%ROWTYPE;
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
  SELECT * INTO v_rule FROM public.music_rules
   WHERE enabled AND target_kind = 'screen_local' AND target_screen_id = p_screen_id LIMIT 1;
  RETURN jsonb_build_object('ok', true, 'designated', FOUND,
    'table_number', v_rule.table_number, 'track_name', v_rule.track_name);
END $$;

-- Atomic claim of this screen's own current order. Old orders are expired, never played.
CREATE OR REPLACE FUNCTION public.music_claim_order(p_screen_id uuid, p_device_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_o public.music_orders%ROWTYPE;
BEGIN
  IF NOT public.music_screen_ok(p_screen_id, p_device_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_device');
  END IF;
  WITH exp AS (
    UPDATE public.music_orders SET status = 'expired', finished_at = now(), detail = 'not_started_in_10s'
     WHERE screen_id = p_screen_id AND status = 'pending' AND expires_at <= now()
    RETURNING id, table_number, button_event_id)
  INSERT INTO public.music_playback_log (order_id, screen_id, table_number, button_event_id, event, detail)
  SELECT id, p_screen_id, table_number, button_event_id, 'expired', 'not_started_in_10s' FROM exp;

  UPDATE public.music_orders o SET status = 'claimed', claimed_at = now()
   WHERE o.id = (SELECT id FROM public.music_orders
                  WHERE screen_id = p_screen_id AND status = 'pending' AND expires_at > now()
                  ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING * INTO v_o;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', true, 'order', NULL); END IF;
  RETURN jsonb_build_object('ok', true, 'order', jsonb_build_object(
    'id', v_o.id, 'table_number', v_o.table_number, 'track_path', v_o.track_path,
    'track_name', v_o.track_name, 'duration_seconds', v_o.duration_seconds,
    'button_event_id', v_o.button_event_id, 'expires_at', v_o.expires_at));
END $$;

CREATE OR REPLACE FUNCTION public.music_report(p_screen_id uuid, p_device_token text,
  p_order_id uuid, p_event text, p_detail text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_o public.music_orders%ROWTYPE;
BEGIN
  IF NOT public.music_screen_ok(p_screen_id, p_device_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_device');
  END IF;
  IF p_event NOT IN ('started','finished','busy','blocked','error','expired') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_event');
  END IF;
  SELECT * INTO v_o FROM public.music_orders WHERE id = p_order_id AND screen_id = p_screen_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF p_event = 'started' AND v_o.status <> 'claimed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_claimed');
  END IF;
  UPDATE public.music_orders SET status = p_event, detail = left(p_detail, 300),
    started_at = CASE WHEN p_event = 'started' THEN now() ELSE started_at END,
    finished_at = CASE WHEN p_event <> 'started' THEN now() ELSE finished_at END
   WHERE id = p_order_id;
  INSERT INTO public.music_playback_log (order_id, screen_id, table_number, button_event_id, event, detail)
  VALUES (p_order_id, p_screen_id, v_o.table_number, v_o.button_event_id, p_event, left(p_detail, 300));
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION public.music_enqueue_from_event(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.music_enqueue_from_event(text) TO service_role;
REVOKE ALL ON FUNCTION public.music_screen_ok(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.music_screen_ok(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.music_screen_heartbeat(uuid, text, text, text, integer) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.music_claim_order(uuid, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.music_report(uuid, text, uuid, text, text) TO anon, authenticated, service_role;

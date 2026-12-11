ALTER TABLE public.dining_tables
  ADD COLUMN safety_color text NOT NULL DEFAULT '#ff0000'
  CONSTRAINT dining_tables_safety_color_hex CHECK (safety_color ~ '^#[0-9a-f]{6}$');

CREATE TABLE public.tablet_table_claims (
  environment public.app_env NOT NULL,
  table_number integer NOT NULL,
  screen_id uuid NOT NULL REFERENCES public.display_screens(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT false,
  original_state jsonb,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, table_number)
);
CREATE INDEX tablet_table_claims_screen_idx ON public.tablet_table_claims (screen_id);
GRANT ALL ON public.tablet_table_claims TO service_role;
ALTER TABLE public.tablet_table_claims ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.tablet_table_claims IS 'Which paired tablet holds each table (/tablet). Server-only: no policies on purpose, reached with the service role after the device token is verified.';
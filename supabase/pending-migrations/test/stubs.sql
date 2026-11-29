-- Minimal stand-ins for the existing schema so the pending migration can be
-- exercised in a throwaway local Postgres (never the shared database).
DO $$ BEGIN CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA auth; CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE TYPE public.app_env AS ENUM ('production','demo');
CREATE TYPE public.app_role AS ENUM ('admin','staff');
CREATE FUNCTION public.has_role(_user_id uuid, _role app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
CREATE FUNCTION public.hash_token(p_token text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(extensions.digest(p_token,'sha256'),'hex') $$;
CREATE TABLE public.dining_tables (table_number integer UNIQUE NOT NULL, button_device_external_id text);
CREATE TABLE public.display_screens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, device_token_hash text, last_seen_at timestamptz);
CREATE TABLE public.button_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key text UNIQUE NOT NULL,
  table_number integer NOT NULL, button integer NOT NULL, environment app_env NOT NULL DEFAULT 'production',
  source text NOT NULL, result text, received_at timestamptz NOT NULL DEFAULT now(), click_type text, device_id text);
INSERT INTO public.dining_tables VALUES (100,'dev100'),(300,'dev300'),(500,'dev500');
INSERT INTO public.display_screens (id,name,device_token_hash) VALUES
  ('11111111-1111-1111-1111-111111111111','ichiban', public.hash_token('token-ichiban-xxxxxxxx')),
  ('22222222-2222-2222-2222-222222222222','otra',    public.hash_token('token-otra-xxxxxxxxxxx'));

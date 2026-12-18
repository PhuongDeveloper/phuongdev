BEGIN;

CREATE TABLE IF NOT EXISTS public.site_campaign_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  theme text NOT NULL DEFAULT 'none' CHECK (theme IN ('none', 'black-friday', 'noel', 'tet')),
  effects_enabled boolean NOT NULL DEFAULT true,
  sound_enabled boolean NOT NULL DEFAULT false
);

INSERT INTO public.site_campaign_settings (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.site_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'announcement' CHECK (kind IN ('announcement', 'event')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1500),
  banner_url text NOT NULL CHECK (char_length(banner_url) BETWEEN 1 AND 2048),
  is_published boolean NOT NULL DEFAULT false,
  starts_at timestamptz,
  ends_at timestamptz,
  priority integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at)
);

CREATE INDEX IF NOT EXISTS site_announcements_public_order_idx
  ON public.site_announcements (priority DESC, created_at DESC, id DESC)
  WHERE is_published;

ALTER TABLE public.site_campaign_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_campaign_settings, public.site_announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.site_campaign_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_announcements TO service_role;

COMMIT;

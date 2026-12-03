-- Admin-managed mobile login hero image URL (public auth branding)

INSERT INTO public.app_settings (key, value, description) VALUES
  (
    'mobile_login_hero_url',
    'null'::jsonb,
    'Public URL for the mobile login screen hero image. Null uses the app bundled fallback.'
  )
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '021_mobile_login_hero',
  'App setting for admin-controlled mobile login hero image'
)
ON CONFLICT (id) DO NOTHING;

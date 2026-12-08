-- ============================================================================
-- Keepers Adventures — Migration 028: Category branding (image + eyebrow)
-- Codes stay immutable. Admins may change display name, eyebrow, and image_url.
-- ============================================================================

ALTER TABLE public.trip_categories
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS eyebrow TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN public.trip_categories.image_url IS
  'Optional public image URL for mobile Discover category tiles.';
COMMENT ON COLUMN public.trip_categories.eyebrow IS
  'Short label above the category name on Discover tiles.';

UPDATE public.trip_categories SET eyebrow = CASE code
  WHEN 'desert_drives' THEN 'Sand & dunes'
  WHEN 'mountain_drives' THEN 'High ground'
  WHEN 'campings' THEN 'Overnight trails'
  WHEN 'off_road_classes' THEN 'Skill & training'
  WHEN 'cross_countries_trips' THEN 'Beyond borders'
  WHEN 'events' THEN 'Club gatherings'
  ELSE eyebrow
END
WHERE eyebrow = '' OR eyebrow IS NULL;

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '028_trip_category_branding',
  'Add image_url and eyebrow to trip_categories for admin-managed Discover tiles'
)
ON CONFLICT (id) DO NOTHING;

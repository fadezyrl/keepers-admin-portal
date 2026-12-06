-- ============================================================================
-- Keepers Adventures — Migration 024: Official trip categories (many-to-many)
-- Additive. Preserves trips.id and bookings. Remaps legacy category labels.
-- Keeps trips.category as denormalized primary label for backward compatibility.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.trip_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.trip_categories IS
  'Official Keepers trip discovery categories (stable code + display name).';

CREATE INDEX IF NOT EXISTS idx_trip_categories_active_order
  ON public.trip_categories (is_active, display_order, name);

CREATE TABLE IF NOT EXISTS public.trip_category_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.trip_categories(id) ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT trip_category_assignments_uidx UNIQUE (trip_id, category_id)
);

COMMENT ON TABLE public.trip_category_assignments IS
  'Many-to-many trip ↔ official category. At least one expected for active trips.';

CREATE INDEX IF NOT EXISTS idx_trip_category_assignments_trip
  ON public.trip_category_assignments (trip_id);

CREATE INDEX IF NOT EXISTS idx_trip_category_assignments_category
  ON public.trip_category_assignments (category_id);

-- Seed six official categories (idempotent by code)
INSERT INTO public.trip_categories (code, name, description, display_order)
VALUES
  (
    'desert_drives',
    'Desert Drives',
    'Desert driving adventures and dune exploration.',
    10
  ),
  (
    'mountain_drives',
    'Mountain Drives',
    'Mountain routes, high-altitude drives and mountain adventures.',
    20
  ),
  (
    'campings',
    'Campings',
    'Camping trips, outdoor stays and overnight adventures.',
    30
  ),
  (
    'off_road_classes',
    'Off-Road Classes',
    'Driving lessons, off-road training, practical sessions and skill development.',
    40
  ),
  (
    'cross_countries_trips',
    'Cross-Countries Trips',
    'Adventures involving travel across countries and international routes.',
    50
  ),
  (
    'events',
    'Events',
    'Community gatherings, special activities, organized events and other Keepers experiences.',
    60
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  display_order = EXCLUDED.display_order,
  is_active = TRUE,
  updated_at = NOW();

-- Drop legacy single-value CHECK so remapped / denormalized labels can update
ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_category_check;

-- Remap legacy denormalized labels on trips.category
UPDATE public.trips
SET category = CASE category
  WHEN 'Camping Drives' THEN 'Campings'
  WHEN 'Trips & Events' THEN 'Events'
  ELSE category
END
WHERE category IN ('Camping Drives', 'Trips & Events');

-- Backfill join rows from denormalized trips.category
INSERT INTO public.trip_category_assignments (trip_id, category_id)
SELECT t.id, tc.id
FROM public.trips t
JOIN public.trip_categories tc ON tc.name = t.category
WHERE t.deleted_at IS NULL
ON CONFLICT (trip_id, category_id) DO NOTHING;

-- Any trip still missing an assignment (unknown legacy label) → Events
INSERT INTO public.trip_category_assignments (trip_id, category_id)
SELECT t.id, tc.id
FROM public.trips t
CROSS JOIN public.trip_categories tc
WHERE tc.code = 'events'
  AND t.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.trip_category_assignments a WHERE a.trip_id = t.id
  )
ON CONFLICT (trip_id, category_id) DO NOTHING;

UPDATE public.trips t
SET category = COALESCE(
  (
    SELECT tc.name
    FROM public.trip_category_assignments a
    JOIN public.trip_categories tc ON tc.id = a.category_id
    WHERE a.trip_id = t.id
    ORDER BY tc.display_order, tc.name
    LIMIT 1
  ),
  'Events'
)
WHERE t.deleted_at IS NULL;

-- Soft constraint: denormalized category should be one of the official names
ALTER TABLE public.trips
  ADD CONSTRAINT trips_category_official_check
  CHECK (
    category IS NULL
    OR category IN (
      'Desert Drives',
      'Mountain Drives',
      'Campings',
      'Off-Road Classes',
      'Cross-Countries Trips',
      'Events'
    )
  );

ALTER TABLE public.trip_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_category_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS trip_categories_select_authenticated
  ON public.trip_categories;
CREATE POLICY trip_categories_select_authenticated
  ON public.trip_categories
  FOR SELECT TO authenticated
  USING (is_active = TRUE);

DROP POLICY IF EXISTS trip_category_assignments_select_authenticated
  ON public.trip_category_assignments;
CREATE POLICY trip_category_assignments_select_authenticated
  ON public.trip_category_assignments
  FOR SELECT TO authenticated
  USING (TRUE);

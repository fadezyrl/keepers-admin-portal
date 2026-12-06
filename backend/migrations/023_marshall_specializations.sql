-- ============================================================================
-- Keepers Adventures 4x4 — Migration 023: Marshall specializations
-- Additive. Multi-select expertise tags for Marshalls / Pre-Marshalls.
-- Does NOT alter roles, permissions, promotion rules, or membership_levels.
-- Specializations never grant Marshall privileges by themselves.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.marshall_specializations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon_key TEXT NOT NULL DEFAULT 'badge_star',
  accent_token TEXT NOT NULL DEFAULT 'stone',
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.marshall_specializations IS
  'Catalog of Marshall expertise segments (geography, terrain, teaching, exploration).';

CREATE INDEX IF NOT EXISTS idx_marshall_specializations_active_order
  ON public.marshall_specializations (is_active, display_order, name);

CREATE TABLE IF NOT EXISTS public.marshall_specialization_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  specialization_id UUID NOT NULL
    REFERENCES public.marshall_specializations(id) ON DELETE RESTRICT,
  assigned_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marshall_specialization_assignments_uidx
    UNIQUE (user_id, specialization_id)
);

COMMENT ON TABLE public.marshall_specialization_assignments IS
  'Many-to-many Marshall ↔ specialization. Admin-managed only.';

CREATE INDEX IF NOT EXISTS idx_marshall_spec_assignments_user
  ON public.marshall_specialization_assignments (user_id);

CREATE INDEX IF NOT EXISTS idx_marshall_spec_assignments_spec
  ON public.marshall_specialization_assignments (specialization_id);

-- Seed official Keepers specializations (idempotent by code)
INSERT INTO public.marshall_specializations (
  code, name, description, icon_key, accent_token, display_order
) VALUES
  (
    'oman',
    'Oman Marshall',
    'Expertise in Oman routes, locations and adventures.',
    'map_pin',
    'sand',
    10
  ),
  (
    'saudi',
    'Saudi Marshall',
    'Expertise in Saudi Arabia routes, locations and adventures.',
    'compass',
    'ember',
    20
  ),
  (
    'mountain',
    'Mountain Marshall',
    'Mountain driving, mountain routes and mountain adventures.',
    'mountain',
    'slate',
    30
  ),
  (
    'camping',
    'Camping Marshall',
    'Camping locations, camping experiences and outdoor activities.',
    'tent',
    'forest',
    40
  ),
  (
    'desert',
    'Desert Marshall',
    'Desert driving, desert routes and desert adventures.',
    'sun',
    'dune',
    50
  ),
  (
    'professor',
    'Professor Marshall',
    'Knowledge sharing, guidance, teaching and helping community members learn.',
    'book',
    'ink',
    60
  ),
  (
    'explorer',
    'Explorer Marshall',
    'Discovering new locations, scouting unexplored areas, researching routes and identifying new adventure opportunities.',
    'binoculars',
    'trail',
    70
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  icon_key = EXCLUDED.icon_key,
  accent_token = EXCLUDED.accent_token,
  display_order = EXCLUDED.display_order,
  is_active = TRUE,
  updated_at = NOW();

ALTER TABLE public.marshall_specializations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marshall_specialization_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marshall_specializations_select_authenticated
  ON public.marshall_specializations;
CREATE POLICY marshall_specializations_select_authenticated
  ON public.marshall_specializations
  FOR SELECT TO authenticated
  USING (is_active = TRUE);

DROP POLICY IF EXISTS marshall_spec_assignments_select_authenticated
  ON public.marshall_specialization_assignments;
CREATE POLICY marshall_spec_assignments_select_authenticated
  ON public.marshall_specialization_assignments
  FOR SELECT TO authenticated
  USING (TRUE);

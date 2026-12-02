-- ============================================================================
-- Keepers Adventures 4x4 — Migration 017: Member reputation dimensions
-- Additive. Preserves existing rating_criteria rows and all historical scores.
-- Driving Skills ← driving, safety, preparedness (+ optional driving_consistency)
-- Respect & Behaviour ← teamwork (+ new respect criteria)
-- Attendance & Punctuality remains attendance-derived (no rating_criteria rows).
-- ============================================================================

ALTER TABLE public.rating_criteria
  ADD COLUMN IF NOT EXISTS dimension TEXT;

ALTER TABLE public.rating_criteria
  DROP CONSTRAINT IF EXISTS rating_criteria_dimension_check;

ALTER TABLE public.rating_criteria
  ADD CONSTRAINT rating_criteria_dimension_check
  CHECK (
    dimension IS NULL
    OR dimension IN ('driving_skills', 'respect_behaviour')
  );

COMMENT ON COLUMN public.rating_criteria.dimension IS
  'Reputation pillar: driving_skills | respect_behaviour. Punctuality is attendance-derived.';

-- Map existing criteria without renaming codes
UPDATE public.rating_criteria
SET dimension = 'driving_skills',
    updated_at = NOW()
WHERE code IN ('driving', 'safety', 'preparedness')
  AND (dimension IS NULL OR dimension IS DISTINCT FROM 'driving_skills');

UPDATE public.rating_criteria
SET dimension = 'respect_behaviour',
    updated_at = NOW()
WHERE code = 'teamwork'
  AND (dimension IS NULL OR dimension IS DISTINCT FROM 'respect_behaviour');

-- Optional clarity criterion under Driving Skills (does not replace preparedness)
INSERT INTO public.rating_criteria (
  code, name, description, min_score, max_score, display_order, is_active, dimension
) VALUES
  (
    'driving_consistency',
    'Driving Consistency',
    'Steady control and reliable driving performance across the drive',
    1, 5, 5, TRUE, 'driving_skills'
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  display_order = EXCLUDED.display_order,
  is_active = TRUE,
  dimension = 'driving_skills',
  updated_at = NOW();

-- Respect & Behaviour criteria (additive)
INSERT INTO public.rating_criteria (
  code, name, description, min_score, max_score, display_order, is_active, dimension
) VALUES
  (
    'respect',
    'Respect',
    'Respect towards fellow members and Marshalls',
    1, 5, 10, TRUE, 'respect_behaviour'
  ),
  (
    'communication',
    'Communication',
    'Clear radio/comms and constructive communication on the drive',
    1, 5, 11, TRUE, 'respect_behaviour'
  ),
  (
    'club_behaviour',
    'Club Behaviour',
    'Conduct that reflects Keepers Adventures club standards',
    1, 5, 12, TRUE, 'respect_behaviour'
  ),
  (
    'responsibility',
    'Responsibility',
    'Accountability for vehicle, gear and group safety duties',
    1, 5, 13, TRUE, 'respect_behaviour'
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  display_order = EXCLUDED.display_order,
  is_active = TRUE,
  dimension = 'respect_behaviour',
  updated_at = NOW();

-- Ensure teamwork stays in Respect pillar and has a clear description
UPDATE public.rating_criteria
SET
  description = COALESCE(
    description,
    'Cooperation with Marshalls and fellow members'
  ),
  dimension = 'respect_behaviour',
  display_order = COALESCE(display_order, 9),
  updated_at = NOW()
WHERE code = 'teamwork';

CREATE INDEX IF NOT EXISTS idx_rating_criteria_dimension
  ON public.rating_criteria (dimension)
  WHERE is_active = TRUE;

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '017_member_reputation_dimensions',
  'Rating criteria dimensions + Respect & Behaviour criteria; historical scores preserved'
)
ON CONFLICT (id) DO NOTHING;

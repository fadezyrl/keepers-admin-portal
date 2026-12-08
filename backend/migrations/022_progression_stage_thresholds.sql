-- ============================================================================
-- Keepers Adventures — Migration 022: Stage drive thresholds (3 / 6 / 15)
-- Uses existing membership_levels.level_number as Stage 1–3 within each rank_group.
-- completed_trips remains lifetime cumulative (never reset on promotion).
-- min_completed_trips = gate to REACH that level (checked against next level).
-- ============================================================================

INSERT INTO public.app_settings (key, value, description) VALUES
  (
    'progression_stage_thresholds',
    '[3, 6, 15]'::jsonb,
    'Drive counts to reach Stage 2, Stage 3, and the next rank-group Stage 1 within each driving rank. Lifetime completed_trips is compared to these cumulative gates.'
  )
ON CONFLICT (key) DO NOTHING;

-- Absolute lifetime gates to REACH each level:
--   group base = groupIndex * 15
--   Stage 1 = base
--   Stage 2 = base + 3
--   Stage 3 = base + 6
--   Next group Stage 1 = base + 15
UPDATE public.membership_levels ml
SET
  min_completed_trips = CASE ml.level_number
    WHEN 1 THEN (g.ord - 1) * 15
    WHEN 2 THEN (g.ord - 1) * 15 + 3
    WHEN 3 THEN (g.ord - 1) * 15 + 6
    ELSE ml.min_completed_trips
  END,
  display_name = CASE
    WHEN ml.rank_group = 'junior' THEN 'Junior Stage ' || ml.level_number::text
    WHEN ml.rank_group = 'intermediate' THEN 'Intermediate Stage ' || ml.level_number::text
    WHEN ml.rank_group = 'intermediate_plus' THEN 'Intermediate+ Stage ' || ml.level_number::text
    WHEN ml.rank_group = 'advanced' THEN 'Advanced Stage ' || ml.level_number::text
    WHEN ml.rank_group = 'advanced_plus' THEN 'Advanced+ Stage ' || ml.level_number::text
    WHEN ml.rank_group = 'pre_marshall' THEN 'Pre-Marshall Stage ' || ml.level_number::text
    WHEN ml.rank_group = 'marshall' THEN 'Marshall Stage ' || ml.level_number::text
    ELSE COALESCE(ml.display_name, ml.name)
  END,
  description = CASE ml.level_number
    WHEN 1 THEN 'Stage 1 entry for this driving rank'
    WHEN 2 THEN 'Stage 2 — requires 3 completed drives within this rank path'
    WHEN 3 THEN 'Stage 3 — requires 6 completed drives; 15 unlocks eligibility for the next driving rank'
    ELSE ml.description
  END,
  updated_at = NOW()
FROM (
  VALUES
    ('junior', 1),
    ('intermediate', 2),
    ('intermediate_plus', 3),
    ('advanced', 4),
    ('advanced_plus', 5),
    ('pre_marshall', 6),
    ('marshall', 7)
) AS g(code, ord)
WHERE ml.rank_group = g.code
  AND ml.level_number IN (1, 2, 3);

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '022_progression_stage_thresholds',
  'Seed stage drive thresholds 3/6/15 and Stage display names on existing 21 levels'
)
ON CONFLICT (id) DO NOTHING;

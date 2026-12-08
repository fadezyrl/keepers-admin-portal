-- ============================================================================
-- Keepers Adventures — Migration 026: Marshall → Ranger display terminology
-- Preserves all role codes, rank_group values, level codes, and permissions.
-- Only updates user-facing name / display_name / description text.
-- ============================================================================

-- Club RBAC roles
UPDATE public.roles
SET
  name = CASE code
    WHEN 'marshall' THEN 'Ranger'
    WHEN 'pre_marshall' THEN 'Pre-Ranger'
    ELSE name
  END,
  description = CASE code
    WHEN 'marshall' THEN REPLACE(REPLACE(COALESCE(description, ''), 'Marshall', 'Ranger'), 'marshall', 'ranger')
    WHEN 'pre_marshall' THEN REPLACE(REPLACE(COALESCE(description, ''), 'Pre-Marshall', 'Pre-Ranger'), 'Marshall', 'Ranger')
    ELSE description
  END
WHERE code IN ('marshall', 'pre_marshall');

-- Driving progression levels (rank groups pre_marshall / marshall)
UPDATE public.membership_levels
SET
  name = CASE rank_group
    WHEN 'pre_marshall' THEN 'Pre-Ranger ' || level_number::text
    WHEN 'marshall' THEN 'Ranger ' || level_number::text
    ELSE name
  END,
  display_name = CASE rank_group
    WHEN 'pre_marshall' THEN 'Pre-Ranger Stage ' || level_number::text
    WHEN 'marshall' THEN 'Ranger Stage ' || level_number::text
    ELSE display_name
  END,
  description = CASE
    WHEN rank_group IN ('pre_marshall', 'marshall') THEN
      REPLACE(REPLACE(COALESCE(description, ''), 'Pre-Marshall', 'Pre-Ranger'), 'Marshall', 'Ranger')
    ELSE description
  END,
  updated_at = NOW()
WHERE rank_group IN ('pre_marshall', 'marshall');

-- Specializations: Oman Marshall → Oman Ranger, etc.
UPDATE public.marshall_specializations
SET
  name = REPLACE(name, 'Marshall', 'Ranger'),
  description = REPLACE(REPLACE(COALESCE(description, ''), 'Marshall', 'Ranger'), 'marshall', 'ranger'),
  updated_at = NOW()
WHERE name ILIKE '%Marshall%';

-- Achievement badges tied to club roles / levels
UPDATE public.achievements
SET
  title = REPLACE(REPLACE(title, 'Pre-Marshall', 'Pre-Ranger'), 'Marshall', 'Ranger'),
  description = REPLACE(REPLACE(COALESCE(description, ''), 'Pre-Marshall', 'Pre-Ranger'), 'Marshall', 'Ranger')
WHERE title ILIKE '%Marshall%'
   OR description ILIKE '%Marshall%';

-- Rating criteria copy (e.g. cooperation with Marshalls)
UPDATE public.rating_criteria
SET
  description = REPLACE(REPLACE(COALESCE(description, ''), 'Marshalls', 'Rangers'), 'Marshall', 'Ranger')
WHERE description ILIKE '%Marshall%';

-- App settings free text that may mention Marshall
UPDATE public.app_settings
SET
  value = CASE
    WHEN jsonb_typeof(value) = 'string' THEN
      to_jsonb(
        REPLACE(
          REPLACE(value #>> '{}', 'Pre-Marshall', 'Pre-Ranger'),
          'Marshall',
          'Ranger'
        )
      )
    ELSE value
  END,
  description = REPLACE(
    REPLACE(COALESCE(description, ''), 'Pre-Marshall', 'Pre-Ranger'),
    'Marshall',
    'Ranger'
  )
WHERE description ILIKE '%Marshall%'
   OR (
     jsonb_typeof(value) = 'string'
     AND value #>> '{}' ILIKE '%Marshall%'
   );

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '026_ranger_terminology',
  'Rename user-facing Marshall/Pre-Marshall labels to Ranger/Pre-Ranger; codes unchanged'
)
ON CONFLICT (id) DO NOTHING;

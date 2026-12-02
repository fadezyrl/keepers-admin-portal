-- ============================================================================
-- Keepers Adventures 4x4 — Migration 019: Promotion celebrations & achievements
-- Additive. Awards only after approved driving upgrades / club role promotions.
-- Does not modify membership_levels, upgrade approval rules, or trip systems.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.achievements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  icon_key TEXT NOT NULL DEFAULT 'badge_star',
  achievement_type TEXT NOT NULL
    CHECK (achievement_type IN ('driving_level', 'club_role')),
  level_code TEXT REFERENCES public.membership_levels(code) ON DELETE SET NULL,
  role_code TEXT,
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.achievements IS
  'Badge catalog for driving-level and club-role promotions.';

CREATE INDEX IF NOT EXISTS idx_achievements_type_order
  ON public.achievements (achievement_type, display_order);

CREATE TABLE IF NOT EXISTS public.member_achievements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  achievement_id UUID NOT NULL REFERENCES public.achievements(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL
    CHECK (source_type IN ('driving_upgrade', 'role_promotion')),
  source_id UUID NOT NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT member_achievements_source_uidx UNIQUE (source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_member_achievements_user
  ON public.member_achievements (user_id, awarded_at DESC);

-- Idempotency is on (source_type, source_id). Same badge code is not re-awarded
-- for the same promotion event; historical promotions are never backfilled.

CREATE TABLE IF NOT EXISTS public.promotion_celebrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  promotion_type TEXT NOT NULL
    CHECK (promotion_type IN ('driving_upgrade', 'role_promotion')),
  previous_label TEXT,
  new_label TEXT NOT NULL,
  previous_code TEXT,
  new_code TEXT,
  source_id UUID NOT NULL,
  achievement_id UUID REFERENCES public.achievements(id) ON DELETE SET NULL,
  member_achievement_id UUID REFERENCES public.member_achievements(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'opened', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opened_at TIMESTAMPTZ,
  dismissed_at TIMESTAMPTZ,
  CONSTRAINT promotion_celebrations_source_uidx UNIQUE (promotion_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_promotion_celebrations_user_status
  ON public.promotion_celebrations (user_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_promotion_celebrations_created
  ON public.promotion_celebrations (created_at DESC);

-- Seed driving-level badges from the 21-level catalog (no structure changes)
INSERT INTO public.achievements (
  code, title, description, icon_key, achievement_type, level_code, display_order
)
SELECT
  'level_' || ml.code,
  COALESCE(ml.display_name, ml.name),
  'Promoted to ' || COALESCE(ml.display_name, ml.name) || ' through Keepers Adventures progression.',
  'badge_level',
  'driving_level',
  ml.code,
  ml.rank
FROM public.membership_levels ml
ON CONFLICT (code) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  level_code = EXCLUDED.level_code,
  display_order = EXCLUDED.display_order,
  is_active = TRUE;

INSERT INTO public.achievements (
  code, title, description, icon_key, achievement_type, role_code, display_order
) VALUES
  (
    'role_pre_marshall',
    'Pre-Marshall',
    'Club role Pre-Marshall granted after Admin approval.',
    'badge_role',
    'club_role',
    'pre_marshall',
    100
  ),
  (
    'role_marshall',
    'Marshall',
    'Club role Marshall granted after Admin approval.',
    'badge_role',
    'club_role',
    'marshall',
    110
  )
ON CONFLICT (code) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  role_code = EXCLUDED.role_code,
  display_order = EXCLUDED.display_order,
  is_active = TRUE;

ALTER TABLE public.achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_celebrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS achievements_select_authenticated ON public.achievements;
CREATE POLICY achievements_select_authenticated ON public.achievements
  FOR SELECT TO authenticated
  USING (is_active = TRUE);

DROP POLICY IF EXISTS member_achievements_select_own_or_public ON public.member_achievements;
CREATE POLICY member_achievements_select_own_or_public ON public.member_achievements
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.member_profiles mp
      WHERE mp.id = member_achievements.user_id
        AND mp.status = 'approved'
        AND mp.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS promotion_celebrations_select_own ON public.promotion_celebrations;
CREATE POLICY promotion_celebrations_select_own ON public.promotion_celebrations
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.roles r ON r.id = ur.role_id
      WHERE ur.user_id = auth.uid()
        AND r.code IN ('admin', 'super_admin')
    )
  );

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '019_promotion_celebrations',
  'Achievement badges + promotion celebrations; awarded only after approved promotions'
)
ON CONFLICT (id) DO NOTHING;

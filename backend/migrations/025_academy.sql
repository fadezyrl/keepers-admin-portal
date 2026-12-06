-- ============================================================================
-- Keepers Adventures — Migration 025: Adventure Academy (Vol. 01)
-- Additive. Manuals, lessons, member learning progress, RBAC.
-- Curriculum content is bootstrapped by academyService (idempotent upsert).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.academy_manuals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  volume_label TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  brand_name TEXT NOT NULL DEFAULT 'Keepers Adventure Academy',
  publisher TEXT NOT NULL DEFAULT 'Keepers Adventures 4x4',
  edition_note TEXT NOT NULL DEFAULT '',
  disclaimer TEXT NOT NULL DEFAULT '',
  vehicle_guidance TEXT NOT NULL DEFAULT '',
  further_learning_note TEXT NOT NULL DEFAULT '',
  cover_page INT NOT NULL DEFAULT 1,
  welcome_page INT NOT NULL DEFAULT 2,
  checklist_page INT,
  pdf_filename TEXT NOT NULL,
  checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  lesson_count INT NOT NULL DEFAULT 0,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TIMESTAMPTZ,
  display_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

COMMENT ON TABLE public.academy_manuals IS
  'Keepers Adventure Academy manuals (Vol. 01+). Publish gates member visibility.';

CREATE TABLE IF NOT EXISTS public.academy_lessons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manual_id UUID NOT NULL REFERENCES public.academy_manuals(id) ON DELETE CASCADE,
  lesson_number INT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  page_number INT NOT NULL,
  sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  illustration_notes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  discussion_prompt TEXT NOT NULL DEFAULT '',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT academy_lessons_manual_number_uidx UNIQUE (manual_id, lesson_number),
  CONSTRAINT academy_lessons_manual_slug_uidx UNIQUE (manual_id, slug)
);

COMMENT ON TABLE public.academy_lessons IS
  'Ordered Academy lessons with structured educational content from the official manual.';

CREATE INDEX IF NOT EXISTS idx_academy_lessons_manual_order
  ON public.academy_lessons (manual_id, display_order, lesson_number);

CREATE TABLE IF NOT EXISTS public.academy_member_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  manual_id UUID NOT NULL REFERENCES public.academy_manuals(id) ON DELETE CASCADE,
  lesson_id UUID NOT NULL REFERENCES public.academy_lessons(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started', 'in_progress', 'completed')),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT academy_member_progress_user_lesson_uidx UNIQUE (user_id, lesson_id)
);

COMMENT ON TABLE public.academy_member_progress IS
  'Per-member Academy lesson progress. One row per user+lesson (no duplicates).';

CREATE INDEX IF NOT EXISTS idx_academy_member_progress_user_manual
  ON public.academy_member_progress (user_id, manual_id, last_accessed_at DESC);

CREATE INDEX IF NOT EXISTS idx_academy_member_progress_manual_status
  ON public.academy_member_progress (manual_id, status);

ALTER TABLE public.academy_manuals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_member_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS academy_manuals_published_select ON public.academy_manuals;
CREATE POLICY academy_manuals_published_select
  ON public.academy_manuals FOR SELECT TO authenticated
  USING (is_published = TRUE);

DROP POLICY IF EXISTS academy_lessons_published_select ON public.academy_lessons;
CREATE POLICY academy_lessons_published_select
  ON public.academy_lessons FOR SELECT TO authenticated
  USING (
    is_published = TRUE
    AND EXISTS (
      SELECT 1 FROM public.academy_manuals m
      WHERE m.id = academy_lessons.manual_id AND m.is_published = TRUE
    )
  );

DROP POLICY IF EXISTS academy_member_progress_own ON public.academy_member_progress;
CREATE POLICY academy_member_progress_own
  ON public.academy_member_progress FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

INSERT INTO public.permissions (code, name, description) VALUES
  ('academy.read', 'Read Academy', 'Access Keepers Adventure Academy learning content'),
  ('academy.manage', 'Manage Academy', 'Publish manuals/lessons and monitor Academy progress')
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE p.code = 'academy.read'
  AND r.code IN ('member', 'pre_marshall', 'marshall', 'admin', 'super_admin')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE p.code = 'academy.manage'
  AND r.code IN ('admin', 'super_admin')
ON CONFLICT DO NOTHING;

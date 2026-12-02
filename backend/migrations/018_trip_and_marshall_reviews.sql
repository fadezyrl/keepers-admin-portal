-- ============================================================================
-- Keepers Adventures 4x4 — Migration 018: Trip reviews & Marshall reviews
-- Additive. Does NOT modify trip_ratings / trip_rating_scores (Marshall→member).
-- Member→trip and Member→Marshall feedback only.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (code, name, description) VALUES
  (
    'reviews.moderate',
    'Moderate adventure reviews',
    'Hide/restore trip and Marshall reviews and view moderation history'
  )
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE p.code = 'reviews.moderate'
  AND r.code IN ('admin', 'super_admin')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Trip reviews (member → adventure)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trip_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  reviewer_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  overall_rating INT NOT NULL CHECK (overall_rating >= 1 AND overall_rating <= 5),
  comment TEXT,
  highlights TEXT,
  status TEXT NOT NULL DEFAULT 'published'
    CHECK (status IN ('published', 'hidden')),
  hidden_at TIMESTAMPTZ,
  hidden_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  hide_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT trip_reviews_one_per_member UNIQUE (trip_id, reviewer_id)
);

COMMENT ON TABLE public.trip_reviews IS
  'Member reviews of completed adventures. Separate from Marshall→member trip_ratings.';

CREATE INDEX IF NOT EXISTS idx_trip_reviews_trip_status
  ON public.trip_reviews (trip_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_trip_reviews_reviewer
  ON public.trip_reviews (reviewer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.trip_review_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id UUID NOT NULL REFERENCES public.trip_reviews(id) ON DELETE CASCADE,
  changed_by UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  action TEXT NOT NULL
    CHECK (action IN ('create', 'update', 'hide', 'restore')),
  previous_payload JSONB,
  new_payload JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trip_review_history_review
  ON public.trip_review_history (review_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Marshall reviews (member → Marshall responsible for the trip)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marshall_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  marshall_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  reviewer_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  leadership INT NOT NULL CHECK (leadership >= 1 AND leadership <= 5),
  communication INT NOT NULL CHECK (communication >= 1 AND communication <= 5),
  safety_management INT NOT NULL CHECK (safety_management >= 1 AND safety_management <= 5),
  driving_guidance INT NOT NULL CHECK (driving_guidance >= 1 AND driving_guidance <= 5),
  overall_performance INT NOT NULL CHECK (overall_performance >= 1 AND overall_performance <= 5),
  overall_score NUMERIC(3,2) NOT NULL,
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'published'
    CHECK (status IN ('published', 'hidden')),
  hidden_at TIMESTAMPTZ,
  hidden_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  hide_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marshall_reviews_one_per_pair UNIQUE (trip_id, marshall_id, reviewer_id),
  CONSTRAINT marshall_reviews_not_self CHECK (marshall_id <> reviewer_id)
);

COMMENT ON TABLE public.marshall_reviews IS
  'Member reviews of Marshalls assigned/responsible for a trip. Separate from trip_ratings.';

CREATE INDEX IF NOT EXISTS idx_marshall_reviews_trip_status
  ON public.marshall_reviews (trip_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marshall_reviews_marshall_status
  ON public.marshall_reviews (marshall_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marshall_reviews_reviewer
  ON public.marshall_reviews (reviewer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.marshall_review_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id UUID NOT NULL REFERENCES public.marshall_reviews(id) ON DELETE CASCADE,
  changed_by UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  action TEXT NOT NULL
    CHECK (action IN ('create', 'update', 'hide', 'restore')),
  previous_payload JSONB,
  new_payload JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_marshall_review_history_review
  ON public.marshall_review_history (review_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_trip_reviews_updated_at ON public.trip_reviews;
CREATE TRIGGER trg_trip_reviews_updated_at
  BEFORE UPDATE ON public.trip_reviews
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_marshall_reviews_updated_at ON public.marshall_reviews;
CREATE TRIGGER trg_marshall_reviews_updated_at
  BEFORE UPDATE ON public.marshall_reviews
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS (defense-in-depth; Express/service role is the write path)
-- ---------------------------------------------------------------------------
ALTER TABLE public.trip_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_review_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marshall_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marshall_review_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS trip_reviews_select_published ON public.trip_reviews;
CREATE POLICY trip_reviews_select_published ON public.trip_reviews
  FOR SELECT TO authenticated
  USING (
    status = 'published'
    OR reviewer_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.roles r ON r.id = ur.role_id
      WHERE ur.user_id = auth.uid()
        AND r.code IN ('admin', 'super_admin')
    )
  );

DROP POLICY IF EXISTS marshall_reviews_select_published ON public.marshall_reviews;
CREATE POLICY marshall_reviews_select_published ON public.marshall_reviews
  FOR SELECT TO authenticated
  USING (
    status = 'published'
    OR reviewer_id = auth.uid()
    OR marshall_id = auth.uid()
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
  '018_trip_and_marshall_reviews',
  'Member trip reviews + Marshall reviews with moderation history; trip_ratings untouched'
)
ON CONFLICT (id) DO NOTHING;

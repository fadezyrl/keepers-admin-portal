-- ============================================================================
-- Keepers Adventures 4x4 — Migration 020: Integration hardening
-- Additive. Aligns completed_trips with completed adventures only.
-- Tightens Marshall review RLS so hidden reviews are not visible to subjects.
-- Does not rewrite 015–019; preserves historical attendance rows.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- completed_trips: only attended members on COMPLETED (non-deleted) trips
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_completed_trips()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_user UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_user := OLD.user_id;
  ELSE
    target_user := NEW.user_id;
  END IF;

  UPDATE public.member_profiles mp
  SET completed_trips = (
    SELECT COUNT(*)::INT
    FROM public.trip_attendance ta
    JOIN public.trips t ON t.id = ta.trip_id
    WHERE ta.user_id = target_user
      AND ta.attended = TRUE
      AND t.status = 'completed'
      AND t.deleted_at IS NULL
  ),
  updated_at = NOW()
  WHERE mp.id = target_user;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.sync_completed_trips() IS
  'Recomputes member_profiles.completed_trips from attended=true on completed, non-deleted trips only.';

-- When a trip becomes completed (or leaves completed), refresh all attendees
CREATE OR REPLACE FUNCTION public.sync_completed_trips_on_trip_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       NEW.status IS DISTINCT FROM OLD.status
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     )
  THEN
    FOR r IN
      SELECT DISTINCT user_id
      FROM public.trip_attendance
      WHERE trip_id = NEW.id
        AND attended = TRUE
    LOOP
      UPDATE public.member_profiles mp
      SET completed_trips = (
        SELECT COUNT(*)::INT
        FROM public.trip_attendance ta
        JOIN public.trips t ON t.id = ta.trip_id
        WHERE ta.user_id = r.user_id
          AND ta.attended = TRUE
          AND t.status = 'completed'
          AND t.deleted_at IS NULL
      ),
      updated_at = NOW()
      WHERE mp.id = r.user_id;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_completed_trips_on_trip_status ON public.trips;
CREATE TRIGGER trg_sync_completed_trips_on_trip_status
AFTER UPDATE OF status, deleted_at ON public.trips
FOR EACH ROW
EXECUTE FUNCTION public.sync_completed_trips_on_trip_status();

-- One-time reconciliation for existing profiles
UPDATE public.member_profiles mp
SET completed_trips = COALESCE((
  SELECT COUNT(*)::INT
  FROM public.trip_attendance ta
  JOIN public.trips t ON t.id = ta.trip_id
  WHERE ta.user_id = mp.id
    AND ta.attended = TRUE
    AND t.status = 'completed'
    AND t.deleted_at IS NULL
), 0),
updated_at = NOW()
WHERE mp.deleted_at IS NULL
  AND mp.completed_trips IS DISTINCT FROM COALESCE((
    SELECT COUNT(*)::INT
    FROM public.trip_attendance ta
    JOIN public.trips t ON t.id = ta.trip_id
    WHERE ta.user_id = mp.id
      AND ta.attended = TRUE
      AND t.status = 'completed'
      AND t.deleted_at IS NULL
  ), 0);

-- ---------------------------------------------------------------------------
-- Marshall reviews: subjects must not see hidden moderation rows via RLS
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS marshall_reviews_select_published ON public.marshall_reviews;
CREATE POLICY marshall_reviews_select_published ON public.marshall_reviews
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

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '020_completed_trips_and_review_rls',
  'completed_trips only on completed trips; tighten marshall review RLS; backfill counts'
)
ON CONFLICT (id) DO NOTHING;

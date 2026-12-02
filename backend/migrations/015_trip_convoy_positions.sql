-- ============================================================================
-- Keepers Adventures 4x4 — Migration 015: Trip convoy positions
-- Additive only. Preserves trip_registrations and historical trip data.
-- Leader = trips.organizer_id (exactly one). Support = at most one eligible role.
-- Drivers = ordered registered participants excluding Leader/Support.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.trip_convoy_positions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  position INT NOT NULL,
  trip_role TEXT NOT NULL
    CHECK (trip_role IN ('leader', 'support', 'driver')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT trip_convoy_position_role_check CHECK (
    (trip_role IN ('leader', 'support') AND position = 0)
    OR (trip_role = 'driver' AND position >= 1)
  )
);

COMMENT ON TABLE public.trip_convoy_positions IS
  'Ordered convoy lineup per trip. Leader syncs to organizer_id; Support optional; drivers 1..n.';
COMMENT ON COLUMN public.trip_convoy_positions.position IS
  '0 for leader/support (role-only). Driver display order starts at 1.';
COMMENT ON COLUMN public.trip_convoy_positions.trip_role IS
  'leader | support | driver';

-- One membership per trip
CREATE UNIQUE INDEX IF NOT EXISTS trip_convoy_trip_user_uidx
  ON public.trip_convoy_positions (trip_id, user_id);

-- Exactly one Leader per trip
CREATE UNIQUE INDEX IF NOT EXISTS trip_convoy_one_leader_uidx
  ON public.trip_convoy_positions (trip_id)
  WHERE trip_role = 'leader';

-- At most one Support per trip
CREATE UNIQUE INDEX IF NOT EXISTS trip_convoy_one_support_uidx
  ON public.trip_convoy_positions (trip_id)
  WHERE trip_role = 'support';

-- Unique driver positions within a trip
CREATE UNIQUE INDEX IF NOT EXISTS trip_convoy_driver_position_uidx
  ON public.trip_convoy_positions (trip_id, position)
  WHERE trip_role = 'driver';

CREATE INDEX IF NOT EXISTS idx_trip_convoy_trip
  ON public.trip_convoy_positions (trip_id);

CREATE INDEX IF NOT EXISTS idx_trip_convoy_user
  ON public.trip_convoy_positions (user_id);

CREATE INDEX IF NOT EXISTS idx_trip_convoy_trip_order
  ON public.trip_convoy_positions (trip_id, trip_role, position);

DROP TRIGGER IF EXISTS trg_trip_convoy_positions_updated_at
  ON public.trip_convoy_positions;
CREATE TRIGGER trg_trip_convoy_positions_updated_at
  BEFORE UPDATE ON public.trip_convoy_positions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Backfill: Leader = organizer; Support from eligible assigned Pre-Marshall /
-- registered Marshall|Pre-Marshall; drivers = other registered members by
-- registration time. Skips trips that already have convoy rows.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t RECORD;
  support_id UUID;
  driver_pos INT;
  reg RECORD;
BEGIN
  FOR t IN
    SELECT id, organizer_id
    FROM public.trips
    WHERE deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.trip_convoy_positions c WHERE c.trip_id = trips.id
      )
  LOOP
    -- Leader from organizer (even if not registered)
    IF t.organizer_id IS NOT NULL THEN
      INSERT INTO public.trip_convoy_positions (trip_id, user_id, position, trip_role)
      VALUES (t.id, t.organizer_id, 0, 'leader')
      ON CONFLICT (trip_id, user_id) DO NOTHING;
    END IF;

    -- Prefer assigned Pre-Marshall who is registered + has pre_marshall/marshall role
    support_id := NULL;
    SELECT a.user_id INTO support_id
    FROM public.trip_pre_marshall_assignments a
    JOIN public.trip_registrations tr
      ON tr.trip_id = a.trip_id AND tr.user_id = a.user_id AND tr.status = 'registered'
    WHERE a.trip_id = t.id
      AND a.user_id IS DISTINCT FROM t.organizer_id
      AND EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id
        WHERE ur.user_id = a.user_id
          AND r.code IN ('pre_marshall', 'marshall')
      )
    ORDER BY a.created_at ASC
    LIMIT 1;

    -- Fallback: first registered eligible Marshall / Pre-Marshall (not organizer)
    IF support_id IS NULL THEN
      SELECT tr.user_id INTO support_id
      FROM public.trip_registrations tr
      WHERE tr.trip_id = t.id
        AND tr.status = 'registered'
        AND tr.user_id IS DISTINCT FROM t.organizer_id
        AND EXISTS (
          SELECT 1
          FROM public.user_roles ur
          JOIN public.roles r ON r.id = ur.role_id
          WHERE ur.user_id = tr.user_id
            AND r.code IN ('pre_marshall', 'marshall')
        )
      ORDER BY tr.registered_at ASC NULLS LAST, tr.created_at ASC
      LIMIT 1;
    END IF;

    IF support_id IS NOT NULL THEN
      INSERT INTO public.trip_convoy_positions (trip_id, user_id, position, trip_role)
      VALUES (t.id, support_id, 0, 'support')
      ON CONFLICT (trip_id, user_id) DO NOTHING;
    END IF;

    driver_pos := 1;
    FOR reg IN
      SELECT tr.user_id
      FROM public.trip_registrations tr
      WHERE tr.trip_id = t.id
        AND tr.status = 'registered'
        AND tr.user_id IS DISTINCT FROM t.organizer_id
        AND (support_id IS NULL OR tr.user_id IS DISTINCT FROM support_id)
      ORDER BY tr.registered_at ASC NULLS LAST, tr.created_at ASC
    LOOP
      INSERT INTO public.trip_convoy_positions (trip_id, user_id, position, trip_role)
      VALUES (t.id, reg.user_id, driver_pos, 'driver')
      ON CONFLICT (trip_id, user_id) DO NOTHING;
      driver_pos := driver_pos + 1;
    END LOOP;
  END LOOP;
END $$;

ALTER TABLE public.trip_convoy_positions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS trip_convoy_select_authenticated ON public.trip_convoy_positions;
CREATE POLICY trip_convoy_select_authenticated ON public.trip_convoy_positions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.trips t
      WHERE t.id = trip_id
        AND t.deleted_at IS NULL
        AND (
          t.status IN ('published', 'completed', 'cancelled')
          OR t.organizer_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id
            WHERE ur.user_id = auth.uid()
              AND r.code IN ('admin', 'super_admin')
          )
        )
    )
  );

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '015_trip_convoy_positions',
  'Trip convoy lineup: leader/support/driver positions with backfill'
)
ON CONFLICT (id) DO NOTHING;

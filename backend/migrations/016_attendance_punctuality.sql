-- ============================================================================
-- Keepers Adventures 4x4 — Migration 016: Attendance punctuality statuses
-- Additive. Preserves trip_attendance.attended for completed_trips triggers.
-- early / on_time / late → attended = TRUE
-- absent / excused → attended = FALSE (excused excluded from completed trips)
-- ============================================================================

ALTER TABLE public.trip_attendance
  ADD COLUMN IF NOT EXISTS attendance_status TEXT;

ALTER TABLE public.trip_attendance
  DROP CONSTRAINT IF EXISTS trip_attendance_status_check;

ALTER TABLE public.trip_attendance
  ADD CONSTRAINT trip_attendance_status_check
  CHECK (
    attendance_status IS NULL
    OR attendance_status IN ('early', 'on_time', 'late', 'absent', 'excused')
  );

COMMENT ON COLUMN public.trip_attendance.attendance_status IS
  'Punctuality status: early|on_time|late|absent|excused. attended is derived for progression.';

-- Backfill before NOT NULL
UPDATE public.trip_attendance
SET attendance_status = CASE
  WHEN attended = TRUE THEN 'on_time'
  ELSE 'absent'
END
WHERE attendance_status IS NULL;

ALTER TABLE public.trip_attendance
  ALTER COLUMN attendance_status SET DEFAULT 'on_time';

ALTER TABLE public.trip_attendance
  ALTER COLUMN attendance_status SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trip_attendance_status
  ON public.trip_attendance (attendance_status);

CREATE INDEX IF NOT EXISTS idx_trip_attendance_user_status
  ON public.trip_attendance (user_id, attendance_status);

-- Keep attended synchronized whenever status changes
CREATE OR REPLACE FUNCTION public.sync_trip_attendance_attended()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.attendance_status IS NULL THEN
    NEW.attendance_status := CASE WHEN COALESCE(NEW.attended, TRUE) THEN 'on_time' ELSE 'absent' END;
  END IF;

  NEW.attended := NEW.attendance_status IN ('early', 'on_time', 'late');
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_trip_attendance_attended ON public.trip_attendance;
CREATE TRIGGER trg_sync_trip_attendance_attended
  BEFORE INSERT OR UPDATE OF attendance_status, attended
  ON public.trip_attendance
  FOR EACH ROW EXECUTE FUNCTION public.sync_trip_attendance_attended();

-- Ensure generic updated_at trigger remains
DROP TRIGGER IF EXISTS trg_trip_attendance_updated_at ON public.trip_attendance;
CREATE TRIGGER trg_trip_attendance_updated_at
  BEFORE UPDATE ON public.trip_attendance
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Correction / audit history
CREATE TABLE IF NOT EXISTS public.trip_attendance_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES public.trip_attendance(id) ON DELETE CASCADE,
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  changed_by UUID NOT NULL REFERENCES auth.users(id),
  previous_status TEXT,
  new_status TEXT NOT NULL
    CHECK (new_status IN ('early', 'on_time', 'late', 'absent', 'excused')),
  previous_attended BOOLEAN,
  new_attended BOOLEAN NOT NULL,
  previous_notes TEXT,
  new_notes TEXT,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trip_attendance_history_attendance
  ON public.trip_attendance_history (attendance_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_trip_attendance_history_trip
  ON public.trip_attendance_history (trip_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_trip_attendance_history_user
  ON public.trip_attendance_history (user_id, created_at DESC);

ALTER TABLE public.trip_attendance_history ENABLE ROW LEVEL SECURITY;

-- Reconcile attended from status after backfill (idempotent)
UPDATE public.trip_attendance
SET attended = (attendance_status IN ('early', 'on_time', 'late')),
    updated_at = NOW()
WHERE attended IS DISTINCT FROM (attendance_status IN ('early', 'on_time', 'late'));

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '016_attendance_punctuality',
  'Attendance punctuality statuses + history; attended stays progression-compatible'
)
ON CONFLICT (id) DO NOTHING;

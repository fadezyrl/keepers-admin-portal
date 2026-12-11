-- 029_foundation_extensions.sql
-- P2 Vision 2030 Phase 1 Foundation schema extensions.
-- Additive / safe to re-run where IF NOT EXISTS / DO blocks allow.
-- Do NOT run against production from agent tooling without explicit approval.

-- ---------------------------------------------------------------------------
-- My Garage — vehicle detail fields
-- ---------------------------------------------------------------------------
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS color TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS drive_type TEXT,
  ADD COLUMN IF NOT EXISTS tire_size TEXT,
  ADD COLUMN IF NOT EXISTS recovery_gear TEXT,
  ADD COLUMN IF NOT EXISTS modifications TEXT;

COMMENT ON COLUMN public.vehicles.drive_type IS 'Optional drivetrain label (e.g. 4WD, AWD)';
COMMENT ON COLUMN public.vehicles.recovery_gear IS 'Free-text recovery setup notes';
COMMENT ON COLUMN public.vehicles.modifications IS 'Free-text off-road modifications';

-- Ensure at most one primary vehicle per user before unique index
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY user_id
           ORDER BY is_primary DESC, updated_at DESC, created_at DESC
         ) AS rn
  FROM public.vehicles
  WHERE deleted_at IS NULL
)
UPDATE public.vehicles v
SET is_primary = (ranked.rn = 1),
    updated_at = NOW()
FROM ranked
WHERE v.id = ranked.id
  AND v.deleted_at IS NULL
  AND v.is_primary IS DISTINCT FROM (ranked.rn = 1);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_one_primary_per_user
  ON public.vehicles (user_id)
  WHERE is_primary = TRUE AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Adventure registration — vehicle association + Foundation options
-- ---------------------------------------------------------------------------
ALTER TABLE public.trip_registrations
  ADD COLUMN IF NOT EXISTS vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS passengers_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS children_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pets_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS camping_mode TEXT,
  ADD COLUMN IF NOT EXISTS meeting_point_note TEXT,
  ADD COLUMN IF NOT EXISTS safety_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS emergency_confirmed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trip_registrations_passengers_count_check'
  ) THEN
    ALTER TABLE public.trip_registrations
      ADD CONSTRAINT trip_registrations_passengers_count_check
      CHECK (passengers_count >= 0 AND passengers_count <= 20);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trip_registrations_children_count_check'
  ) THEN
    ALTER TABLE public.trip_registrations
      ADD CONSTRAINT trip_registrations_children_count_check
      CHECK (children_count >= 0 AND children_count <= 20);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trip_registrations_pets_count_check'
  ) THEN
    ALTER TABLE public.trip_registrations
      ADD CONSTRAINT trip_registrations_pets_count_check
      CHECK (pets_count >= 0 AND pets_count <= 10);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trip_registrations_camping_mode_check'
  ) THEN
    ALTER TABLE public.trip_registrations
      ADD CONSTRAINT trip_registrations_camping_mode_check
      CHECK (camping_mode IS NULL OR camping_mode IN ('day', 'camping', 'overnight'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_trip_registrations_vehicle
  ON public.trip_registrations(vehicle_id)
  WHERE vehicle_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Sponsors — description + placement
-- ---------------------------------------------------------------------------
ALTER TABLE public.sponsors
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS placement TEXT NOT NULL DEFAULT 'home';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sponsors_placement_check'
  ) THEN
    ALTER TABLE public.sponsors
      ADD CONSTRAINT sponsors_placement_check
      CHECK (placement IN ('home', 'partners', 'both'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Member profile — membership number, interests, homepage prefs
-- ---------------------------------------------------------------------------
ALTER TABLE public.member_profiles
  ADD COLUMN IF NOT EXISTS membership_number TEXT,
  ADD COLUMN IF NOT EXISTS interests TEXT[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS homepage_preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_profiles_membership_number
  ON public.member_profiles (membership_number)
  WHERE membership_number IS NOT NULL AND deleted_at IS NULL;

-- Backfill membership numbers without colliding with existing K-#### values
WITH max_existing AS (
  SELECT COALESCE(
    MAX(
      CASE
        WHEN membership_number ~ '^K-[0-9]+$'
          THEN substring(membership_number from 3)::int
        ELSE NULL
      END
    ),
    0
  ) AS max_n
  FROM public.member_profiles
  WHERE membership_number IS NOT NULL
),
numbered AS (
  SELECT mp.id,
         'K-' || LPAD(
           (max_existing.max_n + ROW_NUMBER() OVER (ORDER BY mp.created_at ASC, mp.id ASC))::text,
           4,
           '0'
         ) AS next_number
  FROM public.member_profiles mp
  CROSS JOIN max_existing
  WHERE mp.membership_number IS NULL
    AND mp.deleted_at IS NULL
)
UPDATE public.member_profiles mp
SET membership_number = numbered.next_number
FROM numbered
WHERE mp.id = numbered.id;

-- ---------------------------------------------------------------------------
-- Admin notifications permission (reuse announcements.manage for fan-out UI;
-- dedicated code for finer ACL later)
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (code, name, description)
VALUES
  ('notifications.manage', 'Manage notifications', 'Send targeted in-app/push notifications'),
  ('audit.read', 'Read audit logs', 'View audit history')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.code IN ('admin', 'super_admin')
  AND p.code IN ('notifications.manage', 'audit.read')
ON CONFLICT DO NOTHING;

-- Defense-in-depth: members can only select their own non-deleted vehicles via PostgREST
-- (Express API uses service-role / direct SQL and remains authoritative for mutations).
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vehicles_own_select ON public.vehicles;
CREATE POLICY vehicles_own_select ON public.vehicles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND deleted_at IS NULL);

-- Rollback notes (manual):
-- 1. DROP POLICY vehicles_own_select ON public.vehicles;
-- 2. DROP INDEX IF EXISTS idx_member_profiles_membership_number;
-- 3. DROP INDEX IF EXISTS idx_trip_registrations_vehicle;
-- 4. DROP INDEX IF EXISTS idx_vehicles_one_primary_per_user;
-- 5. ALTER TABLE trip_registrations DROP COLUMN IF EXISTS vehicle_id, passengers_count, ...;
-- 6. ALTER TABLE sponsors DROP COLUMN IF EXISTS description, placement;
-- 7. ALTER TABLE member_profiles DROP COLUMN IF EXISTS membership_number, interests, homepage_preferences;
-- 8. ALTER TABLE vehicles DROP COLUMN IF EXISTS color, notes, drive_type, tire_size, recovery_gear, modifications;
-- Do not drop columns in production without a data retention decision.

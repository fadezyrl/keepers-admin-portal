-- 030_adventure_intelligence.sql
-- P3 Vision 2030 Phase 2 — Adventure Intelligence schema.
-- Additive / safe to re-run where IF NOT EXISTS / DO blocks allow.
-- Do NOT run against production/staging from agent tooling without explicit approval.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (code, name, description) VALUES
  ('adventure.routes.read', 'Read adventure routes', 'View published adventure routes'),
  ('adventure.routes.manage', 'Manage adventure routes', 'Create/edit/publish adventure routes'),
  ('adventure.gps.record', 'Record GPS tracks', 'Create and finalize personal GPS recordings'),
  ('adventure.scout.submit', 'Submit scouting reports', 'Submit route scouting observations'),
  ('adventure.scout.review', 'Review scouting reports', 'Approve/reject scouting submissions'),
  ('adventure.packs.read', 'Read offline packs', 'List and download offline adventure packs'),
  ('adventure.packs.manage', 'Manage offline packs', 'Publish and version offline adventure packs'),
  ('adventure.convoy.live', 'Live convoy participate', 'Join live convoy sessions and share location when opted in'),
  ('adventure.convoy.manage', 'Manage live convoy', 'Start/end live convoy sessions for authorized trips'),
  ('adventure.radar.read', 'Read adventure radar', 'View adventure condition assessments'),
  ('adventure.recovery.request', 'Request recovery assist', 'Create recovery assistance requests'),
  ('adventure.recovery.manage', 'Manage recovery assist', 'Acknowledge, assign, and resolve recovery requests')
ON CONFLICT (code) DO NOTHING;

-- Members: read published routes/packs/radar; GPS; recovery request; live convoy participate
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.code IN ('member', 'pre_marshall', 'marshall', 'admin', 'super_admin')
  AND p.code IN (
    'adventure.routes.read',
    'adventure.gps.record',
    'adventure.packs.read',
    'adventure.convoy.live',
    'adventure.radar.read',
    'adventure.recovery.request'
  )
ON CONFLICT DO NOTHING;

-- Rangers (marshall / pre_marshall): scout submit + convoy manage + recovery manage
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.code IN ('pre_marshall', 'marshall', 'admin', 'super_admin')
  AND p.code IN (
    'adventure.scout.submit',
    'adventure.convoy.manage',
    'adventure.recovery.manage'
  )
ON CONFLICT DO NOTHING;

-- Admins: route/pack/scout review management
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.code IN ('admin', 'super_admin')
  AND p.code IN (
    'adventure.routes.manage',
    'adventure.scout.review',
    'adventure.packs.manage'
  )
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Adventure routes (Explorer Map catalog)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.adventure_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL DEFAULT 'desert',
  difficulty TEXT NOT NULL DEFAULT 'moderate',
  terrain TEXT,
  distance_km NUMERIC(10, 2),
  estimated_duration_minutes INT,
  elevation_gain_m NUMERIC(10, 2),
  region TEXT,
  country_code TEXT DEFAULT 'AE',
  center_latitude DOUBLE PRECISION,
  center_longitude DOUBLE PRECISION,
  bounding_box JSONB,
  geometry JSONB NOT NULL DEFAULT '{"type":"LineString","coordinates":[]}'::jsonb,
  waypoints JSONB NOT NULL DEFAULT '[]'::jsonb,
  attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft',
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  published_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT adventure_routes_category_check CHECK (
    category IN (
      'desert', 'mountain', 'wadi', 'beach', 'camping', 'waterfall',
      'viewpoint', 'fuel', 'workshop', 'recovery', 'emergency',
      'border', 'partner', 'other'
    )
  ),
  CONSTRAINT adventure_routes_difficulty_check CHECK (
    difficulty IN ('easy', 'moderate', 'challenging', 'expert')
  ),
  CONSTRAINT adventure_routes_status_check CHECK (
    status IN ('draft', 'published', 'archived')
  ),
  CONSTRAINT adventure_routes_verification_check CHECK (
    verification_status IN ('unverified', 'community', 'admin_reviewed', 'verified')
  )
);

CREATE INDEX IF NOT EXISTS idx_adventure_routes_status
  ON public.adventure_routes (status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_adventure_routes_category
  ON public.adventure_routes (category) WHERE deleted_at IS NULL AND status = 'published';
CREATE INDEX IF NOT EXISTS idx_adventure_routes_difficulty
  ON public.adventure_routes (difficulty) WHERE deleted_at IS NULL AND status = 'published';

COMMENT ON TABLE public.adventure_routes IS 'P3 curated adventure routes for Explorer Map';
COMMENT ON COLUMN public.adventure_routes.geometry IS 'GeoJSON geometry; never invent unverified coordinates in app code';
COMMENT ON COLUMN public.adventure_routes.verification_status IS 'unverified|community|admin_reviewed|verified — UI must not treat unverified as safety fact';

-- ---------------------------------------------------------------------------
-- GPS recordings (personal / scout tracks)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_recordings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  trip_id UUID REFERENCES public.trips(id) ON DELETE SET NULL,
  adventure_route_id UUID REFERENCES public.adventure_routes(id) ON DELETE SET NULL,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'recording',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paused_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  distance_m NUMERIC(12, 2) NOT NULL DEFAULT 0,
  duration_seconds INT NOT NULL DEFAULT 0,
  avg_speed_mps NUMERIC(10, 4),
  point_count INT NOT NULL DEFAULT 0,
  track JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT gps_recordings_status_check CHECK (
    status IN ('recording', 'paused', 'finalized', 'discarded')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gps_recordings_idempotency
  ON public.gps_recordings (user_id, client_idempotency_key)
  WHERE client_idempotency_key IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_gps_recordings_user
  ON public.gps_recordings (user_id, created_at DESC) WHERE deleted_at IS NULL;

COMMENT ON TABLE public.gps_recordings IS 'P3 GPS tracks; track JSONB is array of {lat,lng,t,acc,spd}';

-- ---------------------------------------------------------------------------
-- Scouting reports
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.scouting_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  adventure_route_id UUID REFERENCES public.adventure_routes(id) ON DELETE SET NULL,
  trip_id UUID REFERENCES public.trips(id) ON DELETE SET NULL,
  gps_recording_id UUID REFERENCES public.gps_recordings(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  observation_type TEXT NOT NULL DEFAULT 'condition',
  terrain_notes TEXT,
  obstacle_notes TEXT,
  condition_notes TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  review_notes TEXT,
  reviewed_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  verification_label TEXT NOT NULL DEFAULT 'unverified',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT scouting_reports_type_check CHECK (
    observation_type IN (
      'condition', 'obstacle', 'terrain', 'waypoint', 'hazard', 'alternative', 'other'
    )
  ),
  CONSTRAINT scouting_reports_status_check CHECK (
    status IN ('pending', 'approved', 'rejected', 'needs_info')
  ),
  CONSTRAINT scouting_reports_verification_check CHECK (
    verification_label IN ('unverified', 'community', 'admin_reviewed', 'verified')
  )
);

CREATE INDEX IF NOT EXISTS idx_scouting_reports_status
  ON public.scouting_reports (status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_scouting_reports_route
  ON public.scouting_reports (adventure_route_id) WHERE deleted_at IS NULL;

COMMENT ON COLUMN public.scouting_reports.verification_label IS 'Must be shown distinctly from verified safety facts';

-- ---------------------------------------------------------------------------
-- Offline adventure packs (route data — not map tiles)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.offline_adventure_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  trip_id UUID REFERENCES public.trips(id) ON DELETE SET NULL,
  version INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  byte_size INT,
  checksum_sha256 TEXT,
  published_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT offline_packs_status_check CHECK (
    status IN ('draft', 'published', 'retired')
  ),
  CONSTRAINT offline_packs_version_check CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_offline_packs_status
  ON public.offline_adventure_packs (status) WHERE deleted_at IS NULL;

COMMENT ON TABLE public.offline_adventure_packs IS 'P3 offline packs: itinerary/route GeoJSON/safety — NOT proprietary map tiles';

-- ---------------------------------------------------------------------------
-- Live convoy sessions (opt-in GPS layer; distinct from trip_convoy_positions)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.convoy_live_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active',
  started_by UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  ended_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  stale_after_seconds INT NOT NULL DEFAULT 120,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT convoy_live_sessions_status_check CHECK (
    status IN ('active', 'ended')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_convoy_live_one_active_per_trip
  ON public.convoy_live_sessions (trip_id)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.convoy_live_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.convoy_live_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ,
  location_sharing_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_latitude DOUBLE PRECISION,
  last_longitude DOUBLE PRECISION,
  last_accuracy_m NUMERIC(10, 2),
  last_heading NUMERIC(6, 2),
  last_speed_mps NUMERIC(10, 4),
  last_location_at TIMESTAMPTZ,
  connection_status TEXT NOT NULL DEFAULT 'connected',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, user_id),
  CONSTRAINT convoy_live_participants_connection_check CHECK (
    connection_status IN ('connected', 'disconnected', 'stale')
  )
);

CREATE INDEX IF NOT EXISTS idx_convoy_live_participants_session
  ON public.convoy_live_participants (session_id) WHERE left_at IS NULL;

COMMENT ON COLUMN public.convoy_live_participants.location_sharing_enabled IS 'Opt-in only; false means never broadcast coordinates';

-- Optional short-retention sample log (cleanup job / TTL expected operationally)
CREATE TABLE IF NOT EXISTS public.convoy_location_samples (
  id BIGSERIAL PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES public.convoy_live_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy_m NUMERIC(10, 2),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_convoy_location_samples_session_time
  ON public.convoy_location_samples (session_id, recorded_at DESC);

-- ---------------------------------------------------------------------------
-- Recovery assist
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recovery_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  trip_id UUID REFERENCES public.trips(id) ON DELETE SET NULL,
  convoy_session_id UUID REFERENCES public.convoy_live_sessions(id) ON DELETE SET NULL,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  problem_type TEXT NOT NULL DEFAULT 'breakdown',
  description TEXT,
  assistance_needed TEXT,
  passenger_count INT NOT NULL DEFAULT 0,
  communication_available BOOLEAN NOT NULL DEFAULT TRUE,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  location_captured_at TIMESTAMPTZ,
  media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'requested',
  acknowledged_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  assigned_to UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  is_emergency_disclaimer_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT recovery_requests_problem_check CHECK (
    problem_type IN (
      'breakdown', 'stuck', 'flat_tire', 'winch', 'fuel', 'medical_non_emergency', 'other'
    )
  ),
  CONSTRAINT recovery_requests_status_check CHECK (
    status IN (
      'requested', 'acknowledged', 'assigned', 'in_progress', 'resolved', 'cancelled'
    )
  ),
  CONSTRAINT recovery_requests_passengers_check CHECK (
    passenger_count >= 0 AND passenger_count <= 20
  )
);

CREATE INDEX IF NOT EXISTS idx_recovery_requests_status
  ON public.recovery_requests (status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recovery_requests_trip
  ON public.recovery_requests (trip_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.recovery_request_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.recovery_requests(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recovery_request_events_request
  ON public.recovery_request_events (request_id, created_at);

-- ---------------------------------------------------------------------------
-- RLS (defense-in-depth; Express service-role remains authoritative)
-- ---------------------------------------------------------------------------
ALTER TABLE public.adventure_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gps_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scouting_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_adventure_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.convoy_live_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.convoy_live_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.convoy_location_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_request_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS adventure_routes_published_select ON public.adventure_routes;
CREATE POLICY adventure_routes_published_select ON public.adventure_routes
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND status = 'published');

DROP POLICY IF EXISTS gps_recordings_own_select ON public.gps_recordings;
CREATE POLICY gps_recordings_own_select ON public.gps_recordings
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND deleted_at IS NULL);

DROP POLICY IF EXISTS scouting_reports_own_or_approved_select ON public.scouting_reports;
CREATE POLICY scouting_reports_own_or_approved_select ON public.scouting_reports
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL AND (
      user_id = auth.uid() OR status = 'approved'
    )
  );

DROP POLICY IF EXISTS offline_packs_published_select ON public.offline_adventure_packs;
CREATE POLICY offline_packs_published_select ON public.offline_adventure_packs
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND status = 'published');

DROP POLICY IF EXISTS recovery_requests_own_select ON public.recovery_requests;
CREATE POLICY recovery_requests_own_select ON public.recovery_requests
  FOR SELECT TO authenticated
  USING (requester_id = auth.uid() AND deleted_at IS NULL);

-- Rollback guidance (manual):
-- 1. DROP POLICY ... on each table above
-- 2. DROP TABLE IF EXISTS recovery_request_events, recovery_requests,
--    convoy_location_samples, convoy_live_participants, convoy_live_sessions,
--    offline_adventure_packs, scouting_reports, gps_recordings, adventure_routes CASCADE;
-- 3. DELETE FROM role_permissions WHERE permission_id IN
--    (SELECT id FROM permissions WHERE code LIKE 'adventure.%');
-- 4. DELETE FROM permissions WHERE code LIKE 'adventure.%';
-- Do not drop in production without retention / client approval.

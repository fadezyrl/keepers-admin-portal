const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { sanitizeGpsSample } = require('../utils/gpsValidation');
const { createNotification } = require('./notificationService');

let convoySocketHub = null;

function setConvoySocketHub(hub) {
  convoySocketHub = hub;
}

function emitSession(sessionId, event, payload) {
  if (convoySocketHub?.emitToConvoySession) {
    convoySocketHub.emitToConvoySession(sessionId, event, payload);
  }
}

async function assertTripParticipantOrManager(actor, tripId) {
  const tripRes = await query(
    `SELECT id, organizer_id, status, title FROM trips WHERE id = $1 AND deleted_at IS NULL`,
    [tripId],
  );
  const trip = tripRes.rows[0];
  if (!trip) throw new AppError(404, 'NOT_FOUND', 'Trip not found');

  const canManage =
    hasPermission(actor, 'adventure.convoy.manage') ||
    hasPermission(actor, 'trips.manage') ||
    (trip.organizer_id === actor.id &&
      (hasPermission(actor, 'trips.create') || hasPermission(actor, 'trips.manage_own')));

  const reg = await query(
    `SELECT id FROM trip_registrations
     WHERE trip_id = $1 AND user_id = $2 AND status = 'registered'`,
    [tripId, actor.id],
  );
  const isParticipant = reg.rows.length > 0 || trip.organizer_id === actor.id;
  return { trip, canManage, isParticipant };
}

function mapSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    tripId: row.trip_id,
    status: row.status,
    startedBy: row.started_by,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    endedBy: row.ended_by,
    staleAfterSeconds: row.stale_after_seconds || 120,
    tripTitle: row.trip_title || undefined,
  };
}

function mapParticipant(row, { staleAfterSeconds = 120, includeLocation = false } = {}) {
  if (!row) return null;
  const sharing = !!row.location_sharing_enabled;
  const lastAt = row.last_location_at ? new Date(row.last_location_at).getTime() : null;
  const ageSec = lastAt ? Math.round((Date.now() - lastAt) / 1000) : null;
  const isStale = !sharing || lastAt == null || ageSec > staleAfterSeconds;
  const out = {
    userId: row.user_id,
    displayName: row.display_name || null,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    locationSharingEnabled: sharing,
    connectionStatus: row.left_at
      ? 'disconnected'
      : isStale
        ? 'stale'
        : row.connection_status || 'connected',
    lastLocationAt: sharing ? row.last_location_at : null,
    locationAgeSeconds: sharing ? ageSec : null,
    isLive: sharing && !isStale && !row.left_at,
    isStale: sharing ? isStale : true,
  };
  if (includeLocation && sharing && row.last_latitude != null && row.last_longitude != null) {
    out.latitude = row.last_latitude;
    out.longitude = row.last_longitude;
    out.accuracyM = row.last_accuracy_m != null ? Number(row.last_accuracy_m) : null;
    out.heading = row.last_heading != null ? Number(row.last_heading) : null;
    out.speedMps = row.last_speed_mps != null ? Number(row.last_speed_mps) : null;
  }
  return out;
}

async function loadParticipants(sessionId, staleAfterSeconds, { includeLocations = false } = {}) {
  const res = await query(
    `SELECT p.*,
            TRIM(CONCAT(COALESCE(mp.first_name,''), ' ', COALESCE(mp.last_name,''))) AS display_name
     FROM convoy_live_participants p
     JOIN member_profiles mp ON mp.id = p.user_id
     WHERE p.session_id = $1 AND p.left_at IS NULL
     ORDER BY p.joined_at ASC`,
    [sessionId],
  );
  return res.rows.map((r) =>
    mapParticipant(r, { staleAfterSeconds, includeLocation: includeLocations }),
  );
}

async function startSession(actor, tripId, req) {
  assertPermission(actor, 'adventure.convoy.manage');
  const { trip, canManage, isParticipant } = await assertTripParticipantOrManager(actor, tripId);
  if (!canManage) {
    throw new AppError(403, 'FORBIDDEN', 'Only authorized Rangers/admins can start live convoy');
  }
  if (!isParticipant && !hasPermission(actor, 'trips.manage')) {
    // organizers covered by isParticipant
  }
  const existing = await query(
    `SELECT * FROM convoy_live_sessions WHERE trip_id = $1 AND status = 'active'`,
    [tripId],
  );
  if (existing.rows[0]) {
    return getSessionSnapshot(actor, existing.rows[0].id);
  }
  const created = await withTransaction(async (client) => {
    const sess = await client.query(
      `INSERT INTO convoy_live_sessions (trip_id, started_by, status)
       VALUES ($1, $2, 'active') RETURNING *`,
      [tripId, actor.id],
    );
    await client.query(
      `INSERT INTO convoy_live_participants (session_id, user_id, location_sharing_enabled)
       VALUES ($1, $2, FALSE)
       ON CONFLICT (session_id, user_id) DO NOTHING`,
      [sess.rows[0].id, actor.id],
    );
    return sess.rows[0];
  });
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.convoy.start',
    entityType: 'convoy_live_session',
    entityId: created.id,
    metadata: { tripId },
    req,
  });
  try {
    const regs = await query(
      `SELECT user_id FROM trip_registrations
       WHERE trip_id = $1 AND status = 'registered'`,
      [tripId],
    );
    for (const r of regs.rows) {
      if (r.user_id === actor.id) continue;
      await createNotification({
        userId: r.user_id,
        type: 'convoy_live_started',
        title: 'Live convoy started',
        body: `Live convoy is active for ${trip.title || 'your adventure'}. Location sharing is opt-in.`,
        data: { tripId, sessionId: created.id },
      });
    }
  } catch {
    // non-fatal
  }
  return getSessionSnapshot(actor, created.id);
}

async function joinSession(actor, sessionId) {
  assertPermission(actor, 'adventure.convoy.live');
  const sess = await query(
    `SELECT s.*, t.title AS trip_title FROM convoy_live_sessions s
     JOIN trips t ON t.id = s.trip_id
     WHERE s.id = $1`,
    [sessionId],
  );
  const session = sess.rows[0];
  if (!session || session.status !== 'active') {
    throw new AppError(404, 'NOT_FOUND', 'Active convoy session not found');
  }
  const { isParticipant, canManage } = await assertTripParticipantOrManager(actor, session.trip_id);
  if (!isParticipant && !canManage) {
    throw new AppError(403, 'FORBIDDEN', 'Only trip participants can join live convoy');
  }
  await query(
    `INSERT INTO convoy_live_participants (session_id, user_id, location_sharing_enabled, connection_status)
     VALUES ($1, $2, FALSE, 'connected')
     ON CONFLICT (session_id, user_id) DO UPDATE SET
       left_at = NULL,
       connection_status = 'connected',
       updated_at = NOW()`,
    [sessionId, actor.id],
  );
  const snap = await getSessionSnapshot(actor, sessionId);
  emitSession(sessionId, 'convoy:participant', {
    sessionId,
    userId: actor.id,
    action: 'joined',
  });
  return snap;
}

async function leaveSession(actor, sessionId) {
  assertPermission(actor, 'adventure.convoy.live');
  await query(
    `UPDATE convoy_live_participants SET
       left_at = NOW(),
       location_sharing_enabled = FALSE,
       connection_status = 'disconnected',
       last_latitude = NULL,
       last_longitude = NULL,
       last_location_at = NULL,
       updated_at = NOW()
     WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`,
    [sessionId, actor.id],
  );
  emitSession(sessionId, 'convoy:participant', {
    sessionId,
    userId: actor.id,
    action: 'left',
  });
  return { sessionId, left: true };
}

async function setLocationSharing(actor, sessionId, enabled) {
  assertPermission(actor, 'adventure.convoy.live');
  const enabledBool = !!enabled;
  const res = await query(
    `UPDATE convoy_live_participants SET
       location_sharing_enabled = $3,
       last_latitude = CASE WHEN $3::boolean THEN last_latitude ELSE NULL END,
       last_longitude = CASE WHEN $3::boolean THEN last_longitude ELSE NULL END,
       last_location_at = CASE WHEN $3::boolean THEN last_location_at ELSE NULL END,
       updated_at = NOW()
     WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL
     RETURNING *`,
    [sessionId, actor.id, enabledBool],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Not an active participant');
  emitSession(sessionId, 'convoy:sharing', {
    sessionId,
    userId: actor.id,
    locationSharingEnabled: enabledBool,
  });
  return mapParticipant(res.rows[0], { includeLocation: false });
}

async function updateLocation(actor, sessionId, body = {}) {
  assertPermission(actor, 'adventure.convoy.live');
  const sess = await query(
    `SELECT * FROM convoy_live_sessions WHERE id = $1 AND status = 'active'`,
    [sessionId],
  );
  if (!sess.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Active session not found');

  const part = await query(
    `SELECT * FROM convoy_live_participants
     WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`,
    [sessionId, actor.id],
  );
  const participant = part.rows[0];
  if (!participant) throw new AppError(403, 'FORBIDDEN', 'Join the convoy session first');
  if (!participant.location_sharing_enabled) {
    throw new AppError(403, 'SHARING_DISABLED', 'Enable location sharing before sending updates');
  }

  const prev =
    participant.last_latitude != null
      ? {
          lat: participant.last_latitude,
          lng: participant.last_longitude,
          t: participant.last_location_at
            ? new Date(participant.last_location_at).getTime()
            : Date.now() - 1000,
        }
      : null;
  const sample = sanitizeGpsSample(body, prev);
  if (!sample) {
    throw new AppError(400, 'INVALID_LOCATION', 'Location sample rejected');
  }

  await query(
    `UPDATE convoy_live_participants SET
       last_latitude = $3,
       last_longitude = $4,
       last_accuracy_m = $5,
       last_heading = $6,
       last_speed_mps = $7,
       last_location_at = to_timestamp($8 / 1000.0),
       connection_status = 'connected',
       updated_at = NOW()
     WHERE session_id = $1 AND user_id = $2`,
    [
      sessionId,
      actor.id,
      sample.lat,
      sample.lng,
      sample.acc,
      body.heading != null ? Number(body.heading) : null,
      sample.spd,
      sample.t,
    ],
  );

  // Short-retention sample (ops should purge old rows)
  await query(
    `INSERT INTO convoy_location_samples (session_id, user_id, latitude, longitude, accuracy_m, recorded_at)
     VALUES ($1,$2,$3,$4,$5, to_timestamp($6 / 1000.0))`,
    [sessionId, actor.id, sample.lat, sample.lng, sample.acc, sample.t],
  );

  const payload = {
    sessionId,
    userId: actor.id,
    latitude: sample.lat,
    longitude: sample.lng,
    accuracyM: sample.acc,
    recordedAt: new Date(sample.t).toISOString(),
    isLive: true,
  };
  emitSession(sessionId, 'convoy:location', payload);
  return payload;
}

async function endSession(actor, sessionId, req) {
  assertPermission(actor, 'adventure.convoy.manage');
  const sess = await query(`SELECT * FROM convoy_live_sessions WHERE id = $1`, [sessionId]);
  if (!sess.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Session not found');
  const { canManage } = await assertTripParticipantOrManager(actor, sess.rows[0].trip_id);
  if (!canManage && sess.rows[0].started_by !== actor.id) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot end this session');
  }
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE convoy_live_sessions SET status = 'ended', ended_at = NOW(), ended_by = $2, updated_at = NOW()
       WHERE id = $1`,
      [sessionId, actor.id],
    );
    await client.query(
      `UPDATE convoy_live_participants SET
         location_sharing_enabled = FALSE,
         left_at = COALESCE(left_at, NOW()),
         last_latitude = NULL,
         last_longitude = NULL,
         last_location_at = NULL,
         connection_status = 'disconnected',
         updated_at = NOW()
       WHERE session_id = $1`,
      [sessionId],
    );
  });
  emitSession(sessionId, 'convoy:ended', { sessionId });
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.convoy.end',
    entityType: 'convoy_live_session',
    entityId: sessionId,
    req,
  });
  return { id: sessionId, status: 'ended' };
}

async function getSessionSnapshot(actor, sessionId) {
  assertPermission(actor, 'adventure.convoy.live');
  const sess = await query(
    `SELECT s.*, t.title AS trip_title FROM convoy_live_sessions s
     JOIN trips t ON t.id = s.trip_id
     WHERE s.id = $1`,
    [sessionId],
  );
  const session = sess.rows[0];
  if (!session) throw new AppError(404, 'NOT_FOUND', 'Session not found');
  const { isParticipant, canManage } = await assertTripParticipantOrManager(
    actor,
    session.trip_id,
  );
  if (!isParticipant && !canManage) {
    throw new AppError(403, 'FORBIDDEN', 'Not authorized for this convoy');
  }
  const staleAfter = session.stale_after_seconds || 120;
  const participants = await loadParticipants(sessionId, staleAfter, {
    includeLocations: true,
  });
  return {
    session: mapSession(session),
    participants,
    privacy: {
      locationSharingOptIn: true,
      staleAfterSeconds: staleAfter,
      note: 'Locations are only shown for members who opted in. Stale positions are never presented as live.',
    },
  };
}

async function getActiveSessionForTrip(actor, tripId) {
  assertPermission(actor, 'adventure.convoy.live');
  const { isParticipant, canManage } = await assertTripParticipantOrManager(actor, tripId);
  if (!isParticipant && !canManage) {
    throw new AppError(403, 'FORBIDDEN', 'Not authorized for this trip convoy');
  }
  const res = await query(
    `SELECT * FROM convoy_live_sessions WHERE trip_id = $1 AND status = 'active'`,
    [tripId],
  );
  if (!res.rows[0]) return { session: null, participants: [] };
  return getSessionSnapshot(actor, res.rows[0].id);
}

async function listActiveSessions(actor) {
  if (!hasPermission(actor, 'adventure.convoy.manage') && !hasPermission(actor, 'trips.manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Admin/Ranger access required');
  }
  const res = await query(
    `SELECT s.*, t.title AS trip_title
     FROM convoy_live_sessions s
     JOIN trips t ON t.id = s.trip_id
     WHERE s.status = 'active'
     ORDER BY s.started_at DESC
     LIMIT 100`,
  );
  // Do not include raw coordinates in list view
  return {
    items: res.rows.map((r) => mapSession(r)),
  };
}

module.exports = {
  setConvoySocketHub,
  startSession,
  joinSession,
  leaveSession,
  setLocationSharing,
  updateLocation,
  endSession,
  getSessionSnapshot,
  getActiveSessionForTrip,
  listActiveSessions,
  mapParticipant,
  mapSession,
};

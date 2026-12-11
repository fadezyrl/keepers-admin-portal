const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission } = require('../middleware/auth');
const {
  computeTrackMetrics,
  filterTrackSamples,
  sanitizeGpsSample,
} = require('../utils/gpsValidation');

const MAX_POINTS_PER_RECORDING = 5000;
const MAX_APPEND_BATCH = 200;

function mapRecording(row, { includeTrack = false } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    userId: row.user_id,
    tripId: row.trip_id,
    adventureRouteId: row.adventure_route_id,
    title: row.title,
    status: row.status,
    startedAt: row.started_at,
    pausedAt: row.paused_at,
    endedAt: row.ended_at,
    distanceM: row.distance_m != null ? Number(row.distance_m) : 0,
    durationSeconds: row.duration_seconds || 0,
    avgSpeedMps: row.avg_speed_mps != null ? Number(row.avg_speed_mps) : null,
    pointCount: row.point_count || 0,
    summary: row.summary || {},
    clientIdempotencyKey: row.client_idempotency_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includeTrack) out.track = row.track || [];
  return out;
}

async function getOwned(userId, id) {
  const res = await query(
    `SELECT * FROM gps_recordings WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [id, userId],
  );
  return res.rows[0] || null;
}

async function startRecording(actor, body = {}, _req) {
  assertPermission(actor, 'adventure.gps.record');
  const key = body.clientIdempotencyKey
    ? String(body.clientIdempotencyKey).slice(0, 120)
    : null;
  if (key) {
    const existing = await query(
      `SELECT * FROM gps_recordings
       WHERE user_id = $1 AND client_idempotency_key = $2 AND deleted_at IS NULL`,
      [actor.id, key],
    );
    if (existing.rows[0]) return mapRecording(existing.rows[0], { includeTrack: true });
  }
  const res = await query(
    `INSERT INTO gps_recordings (
       user_id, trip_id, adventure_route_id, title, status, client_idempotency_key
     ) VALUES ($1,$2,$3,$4,'recording',$5)
     RETURNING *`,
    [
      actor.id,
      body.tripId || null,
      body.adventureRouteId || null,
      body.title ? String(body.title).slice(0, 200) : null,
      key,
    ],
  );
  return mapRecording(res.rows[0], { includeTrack: true });
}

async function appendSamples(actor, id, body = {}) {
  assertPermission(actor, 'adventure.gps.record');
  const row = await getOwned(actor.id, id);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Recording not found');
  if (row.status !== 'recording' && row.status !== 'paused') {
    throw new AppError(409, 'INVALID_STATE', 'Recording is not active');
  }
  const incoming = Array.isArray(body.samples) ? body.samples.slice(0, MAX_APPEND_BATCH) : [];
  if (!incoming.length) {
    throw new AppError(400, 'VALIDATION_ERROR', 'samples array required');
  }
  const existing = Array.isArray(row.track) ? row.track : [];
  if (existing.length >= MAX_POINTS_PER_RECORDING) {
    throw new AppError(400, 'TRACK_TOO_LARGE', 'Maximum track points reached');
  }
  let prev = existing.length ? existing[existing.length - 1] : null;
  const accepted = [];
  for (const raw of incoming) {
    const s = sanitizeGpsSample(raw, prev);
    if (!s) continue;
    accepted.push(s);
    prev = s;
  }
  const merged = existing.concat(accepted).slice(0, MAX_POINTS_PER_RECORDING);
  const metrics = computeTrackMetrics(merged);
  const res = await query(
    `UPDATE gps_recordings SET
       track = $2::jsonb,
       point_count = $3,
       distance_m = $4,
       duration_seconds = $5,
       avg_speed_mps = $6,
       updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      JSON.stringify(metrics.points),
      metrics.pointCount,
      metrics.distanceM,
      metrics.durationSeconds,
      metrics.avgSpeedMps,
    ],
  );
  return {
    recording: mapRecording(res.rows[0]),
    acceptedCount: accepted.length,
    rejectedCount: incoming.length - accepted.length,
  };
}

async function setRecordingStatus(actor, id, status) {
  assertPermission(actor, 'adventure.gps.record');
  const row = await getOwned(actor.id, id);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Recording not found');
  if (status === 'paused') {
    if (row.status !== 'recording') {
      throw new AppError(409, 'INVALID_STATE', 'Can only pause an active recording');
    }
    const res = await query(
      `UPDATE gps_recordings SET status = 'paused', paused_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id],
    );
    return mapRecording(res.rows[0]);
  }
  if (status === 'recording') {
    if (row.status !== 'paused') {
      throw new AppError(409, 'INVALID_STATE', 'Can only resume a paused recording');
    }
    const res = await query(
      `UPDATE gps_recordings SET status = 'recording', paused_at = NULL, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id],
    );
    return mapRecording(res.rows[0]);
  }
  throw new AppError(400, 'VALIDATION_ERROR', 'Unsupported status transition');
}

async function finalizeRecording(actor, id, body = {}) {
  assertPermission(actor, 'adventure.gps.record');
  const row = await getOwned(actor.id, id);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Recording not found');
  if (row.status === 'finalized') return mapRecording(row, { includeTrack: true });
  if (row.status === 'discarded') {
    throw new AppError(409, 'INVALID_STATE', 'Recording was discarded');
  }
  let track = Array.isArray(row.track) ? row.track : [];
  if (Array.isArray(body.samples) && body.samples.length) {
    const metricsPreview = computeTrackMetrics(track.concat(body.samples));
    track = metricsPreview.points.slice(0, MAX_POINTS_PER_RECORDING);
  } else {
    track = filterTrackSamples(track);
  }
  const metrics = computeTrackMetrics(track);
  if (metrics.pointCount < 2) {
    throw new AppError(400, 'INSUFFICIENT_POINTS', 'Need at least 2 valid GPS samples to save');
  }
  const title = body.title != null ? String(body.title).slice(0, 200) : row.title;
  const res = await query(
    `UPDATE gps_recordings SET
       status = 'finalized',
       title = COALESCE($2, title),
       track = $3::jsonb,
       point_count = $4,
       distance_m = $5,
       duration_seconds = $6,
       avg_speed_mps = $7,
       ended_at = NOW(),
       summary = $8::jsonb,
       updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      title,
      JSON.stringify(metrics.points),
      metrics.pointCount,
      metrics.distanceM,
      metrics.durationSeconds,
      metrics.avgSpeedMps,
      JSON.stringify({
        finalizedAt: new Date().toISOString(),
        source: 'mobile',
      }),
    ],
  );
  return mapRecording(res.rows[0], { includeTrack: true });
}

async function discardRecording(actor, id) {
  assertPermission(actor, 'adventure.gps.record');
  const row = await getOwned(actor.id, id);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Recording not found');
  const res = await query(
    `UPDATE gps_recordings SET status = 'discarded', deleted_at = NOW(), updated_at = NOW()
     WHERE id = $1 RETURNING id`,
    [id],
  );
  return { id: res.rows[0].id };
}

async function listMyRecordings(actor, { limit = 30, offset = 0 } = {}) {
  assertPermission(actor, 'adventure.gps.record');
  const lim = Math.min(Number(limit) || 30, 100);
  const off = Math.max(Number(offset) || 0, 0);
  const res = await query(
    `SELECT * FROM gps_recordings
     WHERE user_id = $1 AND deleted_at IS NULL AND status = 'finalized'
     ORDER BY ended_at DESC NULLS LAST, created_at DESC
     LIMIT $2 OFFSET $3`,
    [actor.id, lim, off],
  );
  return { items: res.rows.map((r) => mapRecording(r)), limit: lim, offset: off };
}

async function getMyRecording(actor, id) {
  assertPermission(actor, 'adventure.gps.record');
  const row = await getOwned(actor.id, id);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Recording not found');
  return mapRecording(row, { includeTrack: true });
}

module.exports = {
  mapRecording,
  startRecording,
  appendSamples,
  setRecordingStatus,
  finalizeRecording,
  discardRecording,
  listMyRecordings,
  getMyRecording,
  MAX_POINTS_PER_RECORDING,
  MAX_APPEND_BATCH,
};

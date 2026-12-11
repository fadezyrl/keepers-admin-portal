const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { isValidLatLng } = require('../utils/gpsValidation');
const { createNotification } = require('./notificationService');

const OBS_TYPES = new Set([
  'condition', 'obstacle', 'terrain', 'waypoint', 'hazard', 'alternative', 'other',
]);

function mapReport(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    adventureRouteId: row.adventure_route_id,
    tripId: row.trip_id,
    gpsRecordingId: row.gps_recording_id,
    title: row.title,
    observationType: row.observation_type,
    terrainNotes: row.terrain_notes,
    obstacleNotes: row.obstacle_notes,
    conditionNotes: row.condition_notes,
    latitude: row.latitude,
    longitude: row.longitude,
    observedAt: row.observed_at,
    mediaUrls: row.media_urls || [],
    status: row.status,
    reviewNotes: row.review_notes,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    verificationLabel: row.verification_label,
    isOfficialSafetyFact: row.verification_label === 'verified',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function submitReport(actor, body = {}, req) {
  assertPermission(actor, 'adventure.scout.submit');
  const title = String(body.title || '').trim();
  if (!title || title.length > 200) {
    throw new AppError(400, 'VALIDATION_ERROR', 'title is required');
  }
  const observationType = body.observationType || 'condition';
  if (!OBS_TYPES.has(observationType)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid observationType');
  }
  let lat = body.latitude == null ? null : Number(body.latitude);
  let lng = body.longitude == null ? null : Number(body.longitude);
  if (lat != null || lng != null) {
    if (!isValidLatLng(lat, lng)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid observation coordinates');
    }
  } else {
    lat = null;
    lng = null;
  }
  const mediaUrls = Array.isArray(body.mediaUrls)
    ? body.mediaUrls.map((u) => String(u)).slice(0, 10)
    : [];
  const res = await query(
    `INSERT INTO scouting_reports (
       user_id, adventure_route_id, trip_id, gps_recording_id, title, observation_type,
       terrain_notes, obstacle_notes, condition_notes, latitude, longitude,
       observed_at, media_urls, status, verification_label
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12, NOW()),$13::jsonb,'pending','unverified')
     RETURNING *`,
    [
      actor.id,
      body.adventureRouteId || null,
      body.tripId || null,
      body.gpsRecordingId || null,
      title,
      observationType,
      body.terrainNotes ? String(body.terrainNotes).slice(0, 4000) : null,
      body.obstacleNotes ? String(body.obstacleNotes).slice(0, 4000) : null,
      body.conditionNotes ? String(body.conditionNotes).slice(0, 4000) : null,
      lat,
      lng,
      body.observedAt || null,
      JSON.stringify(mediaUrls),
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.scout.submit',
    entityType: 'scouting_report',
    entityId: res.rows[0].id,
    metadata: { observationType },
    req,
  });
  return mapReport(res.rows[0]);
}

async function listReports(actor, filters = {}) {
  const canReview = hasPermission(actor, 'adventure.scout.review');
  const params = [];
  const where = ['deleted_at IS NULL'];
  if (!canReview) {
    params.push(actor.id);
    where.push(`(user_id = $${params.length} OR status = 'approved')`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  if (filters.adventureRouteId) {
    params.push(filters.adventureRouteId);
    where.push(`adventure_route_id = $${params.length}`);
  }
  if (filters.mineOnly) {
    params.push(actor.id);
    where.push(`user_id = $${params.length}`);
  }
  const limit = Math.min(Number(filters.limit) || 40, 100);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  params.push(limit, offset);
  const res = await query(
    `SELECT * FROM scouting_reports
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: res.rows.map(mapReport), limit, offset };
}

async function getReport(actor, id) {
  const res = await query(
    `SELECT * FROM scouting_reports WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Report not found');
  const canReview = hasPermission(actor, 'adventure.scout.review');
  if (row.user_id !== actor.id && row.status !== 'approved' && !canReview) {
    throw new AppError(404, 'NOT_FOUND', 'Report not found');
  }
  return mapReport(row);
}

async function reviewReport(actor, id, body = {}, req) {
  assertPermission(actor, 'adventure.scout.review');
  const status = body.status;
  if (!['approved', 'rejected', 'needs_info'].includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'status must be approved|rejected|needs_info');
  }
  let verificationLabel = body.verificationLabel || (status === 'approved' ? 'admin_reviewed' : 'unverified');
  if (status !== 'approved') verificationLabel = 'unverified';
  if (!['unverified', 'community', 'admin_reviewed', 'verified'].includes(verificationLabel)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid verificationLabel');
  }
  // Only explicit admin "verified" may be treated as official safety fact in UI
  if (verificationLabel === 'verified' && status !== 'approved') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Only approved reports can be verified');
  }
  const res = await query(
    `UPDATE scouting_reports SET
       status = $2,
       review_notes = $3,
       verification_label = $4,
       reviewed_by = $5,
       reviewed_at = NOW(),
       updated_at = NOW()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [
      id,
      status,
      body.reviewNotes ? String(body.reviewNotes).slice(0, 2000) : null,
      verificationLabel,
      actor.id,
    ],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Report not found');
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.scout.review',
    entityType: 'scouting_report',
    entityId: id,
    metadata: { status, verificationLabel },
    req,
  });
  try {
    await createNotification({
      userId: res.rows[0].user_id,
      type: 'adventure_scout_review',
      title: 'Scouting report reviewed',
      body: `Your scouting report was marked ${status}.`,
      data: { reportId: id, status },
    });
  } catch {
    // non-fatal
  }
  return mapReport(res.rows[0]);
}

module.exports = {
  mapReport,
  submitReport,
  listReports,
  getReport,
  reviewReport,
  OBS_TYPES,
};

const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { isValidLatLng } = require('../utils/gpsValidation');
const { createNotification, notifyMany } = require('./notificationService');

const PROBLEM_TYPES = new Set([
  'breakdown', 'stuck', 'flat_tire', 'winch', 'fuel', 'medical_non_emergency', 'other',
]);
const STATUSES = new Set([
  'requested', 'acknowledged', 'assigned', 'in_progress', 'resolved', 'cancelled',
]);

function mapRequest(row) {
  if (!row) return null;
  return {
    id: row.id,
    requesterId: row.requester_id,
    tripId: row.trip_id,
    convoySessionId: row.convoy_session_id,
    vehicleId: row.vehicle_id,
    problemType: row.problem_type,
    description: row.description,
    assistanceNeeded: row.assistance_needed,
    passengerCount: row.passenger_count,
    communicationAvailable: row.communication_available,
    latitude: row.latitude,
    longitude: row.longitude,
    locationCapturedAt: row.location_captured_at,
    mediaUrls: row.media_urls || [],
    status: row.status,
    acknowledgedBy: row.acknowledged_by,
    acknowledgedAt: row.acknowledged_at,
    assignedTo: row.assigned_to,
    assignedAt: row.assigned_at,
    resolvedAt: row.resolved_at,
    cancelledAt: row.cancelled_at,
    isEmergencyDisclaimerAccepted: row.is_emergency_disclaimer_accepted,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    disclaimer:
      'Keepers Recovery Assist is a community assistance workflow — not an emergency service. For life-threatening emergencies contact local emergency services immediately.',
  };
}

async function appendEvent(clientOrNull, requestId, actorId, fromStatus, toStatus, note) {
  const q = clientOrNull ? clientOrNull.query.bind(clientOrNull) : query;
  await q(
    `INSERT INTO recovery_request_events (request_id, actor_id, from_status, to_status, note)
     VALUES ($1,$2,$3,$4,$5)`,
    [requestId, actorId || null, fromStatus || null, toStatus, note || null],
  );
}

async function notifyManagers(tripId, requestId, title, body) {
  const recipients = new Set();
  if (tripId) {
    const trip = await query(
      `SELECT organizer_id FROM trips WHERE id = $1`,
      [tripId],
    );
    if (trip.rows[0]?.organizer_id) recipients.add(trip.rows[0].organizer_id);
  }
  const admins = await query(
    `SELECT ur.user_id
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE r.code IN ('marshall', 'admin', 'super_admin')`,
  );
  for (const row of admins.rows) recipients.add(row.user_id);
  const ids = [...recipients];
  if (!ids.length) return;
  await notifyMany(ids, {
    type: 'admin',
    title,
    body,
    data: { requestId, screen: 'recovery' },
  });
}

async function createRequest(actor, body = {}, req) {
  assertPermission(actor, 'adventure.recovery.request');
  if (!body.isEmergencyDisclaimerAccepted) {
    throw new AppError(
      400,
      'DISCLAIMER_REQUIRED',
      'You must acknowledge that Recovery Assist is not an emergency service',
    );
  }
  const problemType = body.problemType || 'breakdown';
  if (!PROBLEM_TYPES.has(problemType)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid problemType');
  }
  let lat = body.latitude == null ? null : Number(body.latitude);
  let lng = body.longitude == null ? null : Number(body.longitude);
  if (lat != null || lng != null) {
    if (!isValidLatLng(lat, lng)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid location');
    }
  } else {
    lat = null;
    lng = null;
  }
  const passengerCount = Math.min(20, Math.max(0, Number(body.passengerCount) || 0));
  const mediaUrls = Array.isArray(body.mediaUrls)
    ? body.mediaUrls.map(String).slice(0, 8)
    : [];

  const row = await withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO recovery_requests (
         requester_id, trip_id, convoy_session_id, vehicle_id, problem_type,
         description, assistance_needed, passenger_count, communication_available,
         latitude, longitude, location_captured_at, media_urls, status,
         is_emergency_disclaimer_accepted
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,'requested',TRUE)
       RETURNING *`,
      [
        actor.id,
        body.tripId || null,
        body.convoySessionId || null,
        body.vehicleId || null,
        problemType,
        body.description ? String(body.description).slice(0, 4000) : null,
        body.assistanceNeeded ? String(body.assistanceNeeded).slice(0, 2000) : null,
        passengerCount,
        body.communicationAvailable !== false,
        lat,
        lng,
        lat != null ? new Date() : null,
        JSON.stringify(mediaUrls),
      ],
    );
    await appendEvent(client, res.rows[0].id, actor.id, null, 'requested', 'Request created');
    return res.rows[0];
  });

  await writeAudit({
    actorId: actor.id,
    action: 'adventure.recovery.create',
    entityType: 'recovery_request',
    entityId: row.id,
    metadata: { problemType, tripId: body.tripId || null },
    req,
  });

  try {
    await notifyManagers(
      body.tripId || null,
      row.id,
      'Recovery assistance requested',
      'A member requested community recovery assistance. This is not an emergency dispatch.',
    );
  } catch {
    // non-fatal
  }

  return mapRequest(row);
}

async function listRequests(actor, filters = {}) {
  const canManage = hasPermission(actor, 'adventure.recovery.manage');
  const params = [];
  const where = ['deleted_at IS NULL'];
  if (!canManage) {
    params.push(actor.id);
    where.push(`requester_id = $${params.length}`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  if (filters.tripId) {
    params.push(filters.tripId);
    where.push(`trip_id = $${params.length}`);
  }
  const limit = Math.min(Number(filters.limit) || 40, 100);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  params.push(limit, offset);
  const res = await query(
    `SELECT * FROM recovery_requests
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: res.rows.map(mapRequest), limit, offset };
}

async function getRequest(actor, id) {
  const res = await query(
    `SELECT * FROM recovery_requests WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Request not found');
  const canManage = hasPermission(actor, 'adventure.recovery.manage');
  if (row.requester_id !== actor.id && !canManage) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view this recovery request');
  }
  const events = await query(
    `SELECT * FROM recovery_request_events WHERE request_id = $1 ORDER BY created_at ASC`,
    [id],
  );
  return {
    ...mapRequest(row),
    events: events.rows.map((e) => ({
      id: e.id,
      actorId: e.actor_id,
      fromStatus: e.from_status,
      toStatus: e.to_status,
      note: e.note,
      createdAt: e.created_at,
    })),
  };
}

async function transition(actor, id, toStatus, body = {}, req) {
  assertPermission(actor, 'adventure.recovery.manage');
  if (!STATUSES.has(toStatus)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
  }
  const existing = await query(
    `SELECT * FROM recovery_requests WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Request not found');
  if (row.status === 'resolved' || row.status === 'cancelled') {
    throw new AppError(409, 'INVALID_STATE', 'Request is already closed');
  }

  const updates = {
    status: toStatus,
    acknowledged_by: row.acknowledged_by,
    acknowledged_at: row.acknowledged_at,
    assigned_to: row.assigned_to,
    assigned_at: row.assigned_at,
    resolved_at: row.resolved_at,
    cancelled_at: row.cancelled_at,
  };
  if (toStatus === 'acknowledged') {
    updates.acknowledged_by = actor.id;
    updates.acknowledged_at = new Date();
  }
  if (toStatus === 'assigned') {
    const assignee = body.assignedTo || actor.id;
    updates.assigned_to = assignee;
    updates.assigned_at = new Date();
    if (!updates.acknowledged_by) {
      updates.acknowledged_by = actor.id;
      updates.acknowledged_at = new Date();
    }
  }
  if (toStatus === 'in_progress' && !updates.assigned_to) {
    updates.assigned_to = actor.id;
    updates.assigned_at = new Date();
  }
  if (toStatus === 'resolved') updates.resolved_at = new Date();
  if (toStatus === 'cancelled') updates.cancelled_at = new Date();

  const res = await withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE recovery_requests SET
         status = $2,
         acknowledged_by = $3,
         acknowledged_at = $4,
         assigned_to = $5,
         assigned_at = $6,
         resolved_at = $7,
         cancelled_at = $8,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        updates.status,
        updates.acknowledged_by,
        updates.acknowledged_at,
        updates.assigned_to,
        updates.assigned_at,
        updates.resolved_at,
        updates.cancelled_at,
      ],
    );
    await appendEvent(
      client,
      id,
      actor.id,
      row.status,
      toStatus,
      body.note ? String(body.note).slice(0, 1000) : null,
    );
    return updated.rows[0];
  });

  await writeAudit({
    actorId: actor.id,
    action: 'adventure.recovery.transition',
    entityType: 'recovery_request',
    entityId: id,
    metadata: { from: row.status, to: toStatus },
    req,
  });

  try {
    await createNotification({
      userId: row.requester_id,
      type: 'admin',
      title: 'Recovery request updated',
      body: `Status is now ${toStatus}.`,
      data: { requestId: id, status: toStatus },
    });
  } catch {
    // non-fatal
  }

  return mapRequest(res);
}

async function cancelOwnRequest(actor, id, req) {
  assertPermission(actor, 'adventure.recovery.request');
  const existing = await query(
    `SELECT * FROM recovery_requests WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Request not found');
  if (row.requester_id !== actor.id) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot cancel another member request');
  }
  if (['resolved', 'cancelled'].includes(row.status)) {
    throw new AppError(409, 'INVALID_STATE', 'Request already closed');
  }
  const res = await withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE recovery_requests SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id],
    );
    await appendEvent(client, id, actor.id, row.status, 'cancelled', 'Cancelled by requester');
    return updated.rows[0];
  });
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.recovery.cancel',
    entityType: 'recovery_request',
    entityId: id,
    req,
  });
  return mapRequest(res);
}

module.exports = {
  mapRequest,
  createRequest,
  listRequests,
  getRequest,
  transition,
  cancelOwnRequest,
  PROBLEM_TYPES,
  STATUSES,
};

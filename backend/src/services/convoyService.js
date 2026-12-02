const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { createNotification } = require('./notificationService');
const { presets: cachePresets } = require('./cacheInvalidationService');
const { hasPermission } = require('../middleware/auth');

const ACTIVE_REG_STATUS = 'registered';
const SUPPORT_ROLE_CODES = ['pre_marshall', 'marshall'];

/** Pure: validate sequential driver positions starting at 1 with no gaps/dupes. */
function assertSequentialDriverPositions(positions) {
  const nums = [...positions].map(Number).sort((a, b) => a - b);
  if (nums.length === 0) return true;
  for (let i = 0; i < nums.length; i += 1) {
    if (nums[i] !== i + 1) {
      return false;
    }
  }
  return true;
}

/** Pure: normalize PUT payload into support + ordered driver ids. */
function normalizeConvoyPutPayload(body = {}) {
  const supportUserId =
    body.supportUserId === undefined
      ? undefined
      : body.supportUserId === null || body.supportUserId === ''
        ? null
        : String(body.supportUserId);

  if (!Array.isArray(body.driverUserIds)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'driverUserIds must be an array of member ids in convoy order',
    );
  }

  const driverUserIds = body.driverUserIds.map((id) => String(id));
  const seen = new Set();
  for (const id of driverUserIds) {
    if (!id) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Driver ids must be non-empty');
    }
    if (seen.has(id)) {
      throw new AppError(400, 'DUPLICATE_MEMBER', 'Duplicate driver in convoy lineup');
    }
    seen.add(id);
  }

  if (supportUserId && seen.has(supportUserId)) {
    throw new AppError(
      400,
      'DUPLICATE_MEMBER',
      'Support member cannot also appear as a driver',
    );
  }

  return {
    supportUserId,
    driverUserIds,
    expectedVersion:
      body.expectedVersion != null ? String(body.expectedVersion) : null,
  };
}

function canManageTripConvoy(trip, actor) {
  if (!actor?.id) return false;
  if (hasPermission(actor, 'trips.manage')) return true;
  if (
    hasPermission(actor, 'trips.manage_own') &&
    trip?.organizer_id === actor.id
  ) {
    return true;
  }
  // Organizer with marshall-style create access can manage their drive convoy
  if (
    trip?.organizer_id === actor.id &&
    (hasPermission(actor, 'trips.create') ||
      hasPermission(actor, 'trips.manage_own'))
  ) {
    return true;
  }
  return false;
}

function assertCanManageTripConvoy(trip, actor) {
  if (canManageTripConvoy(trip, actor)) return;
  throw new AppError(403, 'FORBIDDEN', 'Not authorized to manage this convoy');
}

function mapMemberRow(row) {
  if (!row) return null;
  return {
    id: row.user_id || row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
    username: row.username || null,
    avatar: row.avatar_url || null,
    membershipLevel:
      row.membership_display_name ||
      row.membership_name ||
      row.membership_code ||
      null,
    membershipCode: row.membership_code || null,
    membershipRank:
      row.membership_rank != null ? Number(row.membership_rank) : null,
    clubRoles: row.club_roles || [],
    registrationStatus: row.registration_status || null,
    profileStatus: row.profile_status || null,
  };
}

async function getTripRow(clientOrNull, tripId) {
  const runner = clientOrNull
    ? (text, params) => clientOrNull.query(text, params)
    : query;
  const res = await runner(
    `SELECT * FROM trips WHERE id = $1 AND deleted_at IS NULL`,
    [tripId],
  );
  return res.rows[0] || null;
}

async function loadConvoyRows(clientOrNull, tripId) {
  const runner = clientOrNull
    ? (text, params) => clientOrNull.query(text, params)
    : query;
  const res = await runner(
    `SELECT
       c.id,
       c.trip_id,
       c.user_id,
       c.position,
       c.trip_role,
       c.created_at,
       c.updated_at,
       mp.first_name,
       mp.last_name,
       mp.username,
       mp.avatar_url,
       mp.status AS profile_status,
       ml.code AS membership_code,
       ml.name AS membership_name,
       ml.display_name AS membership_display_name,
       ml.rank AS membership_rank,
       tr.status AS registration_status,
       COALESCE(
         (
           SELECT array_agg(r.code ORDER BY
             CASE r.code
               WHEN 'super_admin' THEN 1
               WHEN 'admin' THEN 2
               WHEN 'marshall' THEN 3
               WHEN 'pre_marshall' THEN 4
               ELSE 5
             END)
           FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = c.user_id
         ),
         ARRAY[]::text[]
       ) AS club_roles
     FROM trip_convoy_positions c
     JOIN member_profiles mp ON mp.id = c.user_id
     LEFT JOIN membership_levels ml ON ml.id = mp.membership_level_id
     LEFT JOIN trip_registrations tr
       ON tr.trip_id = c.trip_id AND tr.user_id = c.user_id
     WHERE c.trip_id = $1
     ORDER BY
       CASE c.trip_role
         WHEN 'leader' THEN 0
         WHEN 'support' THEN 1
         ELSE 2
       END,
       c.position ASC,
       c.created_at ASC`,
    [tripId],
  );
  return res.rows;
}

function convoyVersionFromRows(rows) {
  if (!rows.length) return null;
  let max = rows[0].updated_at;
  for (const row of rows) {
    if (row.updated_at && (!max || row.updated_at > max)) {
      max = row.updated_at;
    }
  }
  return max ? new Date(max).toISOString() : null;
}

function buildConvoyPayload(trip, rows, actorId = null) {
  const leaderRow = rows.find((r) => r.trip_role === 'leader') || null;
  const supportRow = rows.find((r) => r.trip_role === 'support') || null;
  const drivers = rows
    .filter((r) => r.trip_role === 'driver')
    .map((r) => ({
      position: r.position,
      role: 'driver',
      member: mapMemberRow(r),
    }));

  const myRow = actorId
    ? rows.find((r) => r.user_id === actorId) || null
    : null;

  const version = convoyVersionFromRows(rows);

  return {
    tripId: trip.id,
    trip: {
      id: trip.id,
      title: trip.title,
      status: trip.status,
      organizerId: trip.organizer_id,
      tripDate: trip.trip_date,
    },
    leader: leaderRow
      ? {
          position: 0,
          role: 'leader',
          member: mapMemberRow(leaderRow),
        }
      : null,
    support: supportRow
      ? {
          position: 0,
          role: 'support',
          member: mapMemberRow(supportRow),
        }
      : null,
    drivers,
    lineup: [
      ...(leaderRow
        ? [{ position: 0, role: 'leader', member: mapMemberRow(leaderRow) }]
        : []),
      ...(supportRow
        ? [{ position: 0, role: 'support', member: mapMemberRow(supportRow) }]
        : []),
      ...drivers,
    ],
    myPosition: myRow
      ? {
          role: myRow.trip_role,
          position: myRow.trip_role === 'driver' ? myRow.position : null,
          label:
            myRow.trip_role === 'leader'
              ? 'Leader'
              : myRow.trip_role === 'support'
                ? 'Support'
                : `Driver ${myRow.position}`,
        }
      : null,
    totalMembers: rows.length,
    version,
    updatedAt: version,
    canManage: false,
  };
}

async function userHasSupportEligibleRole(client, userId) {
  const res = await client.query(
    `SELECT 1
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1 AND r.code = ANY($2::text[])
     LIMIT 1`,
    [userId, SUPPORT_ROLE_CODES],
  );
  return Boolean(res.rows[0]);
}

async function isActivelyRegistered(client, tripId, userId) {
  const res = await client.query(
    `SELECT 1 FROM trip_registrations
     WHERE trip_id = $1 AND user_id = $2 AND status = $3
     LIMIT 1`,
    [tripId, userId, ACTIVE_REG_STATUS],
  );
  return Boolean(res.rows[0]);
}

async function lockTrip(client, tripId) {
  const res = await client.query(
    `SELECT * FROM trips WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [tripId],
  );
  if (!res.rows[0]) {
    throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  }
  return res.rows[0];
}

async function deleteRole(client, tripId, role) {
  await client.query(
    `DELETE FROM trip_convoy_positions WHERE trip_id = $1 AND trip_role = $2`,
    [tripId, role],
  );
}

async function upsertLeader(client, tripId, organizerId) {
  if (!organizerId) {
    await deleteRole(client, tripId, 'leader');
    return;
  }

  // Drop this user from any other convoy role on this trip first
  await client.query(
    `DELETE FROM trip_convoy_positions
     WHERE trip_id = $1 AND user_id = $2 AND trip_role <> 'leader'`,
    [tripId, organizerId],
  );

  const existing = await client.query(
    `SELECT id, user_id FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'leader'
     FOR UPDATE`,
    [tripId],
  );

  if (existing.rows[0]) {
    if (existing.rows[0].user_id === organizerId) {
      await client.query(
        `UPDATE trip_convoy_positions SET updated_at = NOW() WHERE id = $1`,
        [existing.rows[0].id],
      );
      return;
    }
    await client.query(`DELETE FROM trip_convoy_positions WHERE id = $1`, [
      existing.rows[0].id,
    ]);
  }

  await client.query(
    `INSERT INTO trip_convoy_positions (trip_id, user_id, position, trip_role)
     VALUES ($1, $2, 0, 'leader')
     ON CONFLICT (trip_id, user_id) DO UPDATE SET
       trip_role = 'leader',
       position = 0,
       updated_at = NOW()`,
    [tripId, organizerId],
  );
}

async function setSupport(client, tripId, supportUserId, { notifyOnClear = false, actorId = null } = {}) {
  const current = await client.query(
    `SELECT user_id FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'support'
     FOR UPDATE`,
    [tripId],
  );
  const previousSupportId = current.rows[0]?.user_id || null;

  if (!supportUserId) {
    await deleteRole(client, tripId, 'support');
    return { previousSupportId, cleared: Boolean(previousSupportId) };
  }

  if (supportUserId === (await getOrganizerId(client, tripId))) {
    throw new AppError(
      400,
      'INVALID_SUPPORT',
      'Trip Leader cannot also be assigned as Support',
    );
  }

  const eligible = await userHasSupportEligibleRole(client, supportUserId);
  if (!eligible) {
    throw new AppError(
      400,
      'INVALID_SUPPORT',
      'Support must have Pre-Marshall or Marshall club role',
    );
  }

  const registered = await isActivelyRegistered(client, tripId, supportUserId);
  if (!registered) {
    throw new AppError(
      400,
      'INVALID_SUPPORT',
      'Support must have an active registered trip registration',
    );
  }

  await client.query(
    `DELETE FROM trip_convoy_positions
     WHERE trip_id = $1 AND user_id = $2`,
    [tripId, supportUserId],
  );
  await deleteRole(client, tripId, 'support');

  await client.query(
    `INSERT INTO trip_convoy_positions (trip_id, user_id, position, trip_role)
     VALUES ($1, $2, 0, 'support')`,
    [tripId, supportUserId],
  );

  return {
    previousSupportId,
    cleared: false,
    notifyOnClear,
    actorId,
  };
}

async function getOrganizerId(client, tripId) {
  const res = await client.query(
    `SELECT organizer_id FROM trips WHERE id = $1`,
    [tripId],
  );
  return res.rows[0]?.organizer_id || null;
}

async function replaceDrivers(client, tripId, driverUserIds) {
  const organizerId = await getOrganizerId(client, tripId);
  const supportRes = await client.query(
    `SELECT user_id FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'support'`,
    [tripId],
  );
  const supportId = supportRes.rows[0]?.user_id || null;

  for (const userId of driverUserIds) {
    if (userId === organizerId) {
      throw new AppError(
        400,
        'INVALID_DRIVER',
        'Trip Leader cannot also be listed as a driver',
      );
    }
    if (userId === supportId) {
      throw new AppError(
        400,
        'DUPLICATE_MEMBER',
        'Support member cannot also appear as a driver',
      );
    }
    const registered = await isActivelyRegistered(client, tripId, userId);
    if (!registered) {
      throw new AppError(
        400,
        'INVALID_DRIVER',
        'All drivers must have an active registered trip registration',
      );
    }
  }

  // Ensure every registered non-leader/non-support member is included exactly once
  const expected = await client.query(
    `SELECT user_id FROM trip_registrations
     WHERE trip_id = $1 AND status = $2
       AND ($3::uuid IS NULL OR user_id <> $3)
       AND ($4::uuid IS NULL OR user_id <> $4)
     ORDER BY registered_at ASC NULLS LAST, created_at ASC`,
    [tripId, ACTIVE_REG_STATUS, organizerId, supportId],
  );
  const expectedIds = expected.rows.map((r) => r.user_id);
  const expectedSet = new Set(expectedIds);
  const providedSet = new Set(driverUserIds);

  if (expectedSet.size !== providedSet.size) {
    throw new AppError(
      400,
      'LINEUP_MISMATCH',
      'Driver lineup must include every registered participant except Leader and Support',
    );
  }
  for (const id of expectedIds) {
    if (!providedSet.has(id)) {
      throw new AppError(
        400,
        'LINEUP_MISMATCH',
        'Driver lineup is missing a registered participant',
      );
    }
  }

  // Two-phase rewrite to avoid unique position collisions during reorder
  await client.query(
    `DELETE FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'driver'`,
    [tripId],
  );

  let position = 1;
  for (const userId of driverUserIds) {
    await client.query(
      `INSERT INTO trip_convoy_positions (trip_id, user_id, position, trip_role)
       VALUES ($1, $2, $3, 'driver')`,
      [tripId, userId, position],
    );
    position += 1;
  }
}

/**
 * Rebuild drivers from active registrations while preserving relative order
 * of members who remain, appending newcomers by registration time.
 */
async function renumberDriversPreservingOrder(client, tripId) {
  const organizerId = await getOrganizerId(client, tripId);
  const supportRes = await client.query(
    `SELECT user_id FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'support'`,
    [tripId],
  );
  const supportId = supportRes.rows[0]?.user_id || null;

  const current = await client.query(
    `SELECT user_id, position FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'driver'
     ORDER BY position ASC`,
    [tripId],
  );

  const registered = await client.query(
    `SELECT user_id FROM trip_registrations
     WHERE trip_id = $1 AND status = $2
       AND ($3::uuid IS NULL OR user_id <> $3)
       AND ($4::uuid IS NULL OR user_id <> $4)
     ORDER BY registered_at ASC NULLS LAST, created_at ASC`,
    [tripId, ACTIVE_REG_STATUS, organizerId, supportId],
  );

  const registeredSet = new Set(registered.rows.map((r) => r.user_id));
  const kept = current.rows
    .map((r) => r.user_id)
    .filter((id) => registeredSet.has(id));
  const keptSet = new Set(kept);
  const newcomers = registered.rows
    .map((r) => r.user_id)
    .filter((id) => !keptSet.has(id));
  const nextOrder = [...kept, ...newcomers];

  await client.query(
    `DELETE FROM trip_convoy_positions WHERE trip_id = $1 AND trip_role = 'driver'`,
    [tripId],
  );

  let position = 1;
  for (const userId of nextOrder) {
    await client.query(
      `INSERT INTO trip_convoy_positions (trip_id, user_id, position, trip_role)
       VALUES ($1, $2, $3, 'driver')`,
      [tripId, userId, position],
    );
    position += 1;
  }

  return nextOrder;
}

async function clearIneligibleSupport(client, tripId, { notify = true } = {}) {
  const support = await client.query(
    `SELECT user_id FROM trip_convoy_positions
     WHERE trip_id = $1 AND trip_role = 'support'
     FOR UPDATE`,
    [tripId],
  );
  if (!support.rows[0]) return { cleared: false };

  const userId = support.rows[0].user_id;
  const eligible = await userHasSupportEligibleRole(client, userId);
  const registered = await isActivelyRegistered(client, tripId, userId);

  if (eligible && registered) {
    return { cleared: false, userId };
  }

  await deleteRole(client, tripId, 'support');
  return { cleared: true, userId, notify };
}

/**
 * Ensure leader exists and convoy reflects current registrations.
 * Safe to call repeatedly. Uses trip row lock when client provided.
 */
async function syncConvoyForTrip(tripId, client = null) {
  const run = async (tx) => {
    const trip = await lockTrip(tx, tripId);
    await upsertLeader(tx, tripId, trip.organizer_id);

    const cleared = await clearIneligibleSupport(tx, tripId, { notify: true });
    await renumberDriversPreservingOrder(tx, tripId);

    const rows = await loadConvoyRows(tx, tripId);
    return { trip, rows, clearedSupport: cleared };
  };

  if (client) {
    return run(client);
  }
  return withTransaction(run);
}

async function notifySupportCleared(trip, clearedUserId) {
  if (!trip?.organizer_id || !clearedUserId) return;
  try {
    await createNotification({
      userId: trip.organizer_id,
      type: 'trip',
      title: 'Convoy Support cleared',
      body: `Support was removed from “${trip.title}” because the member is no longer eligible or registered.`,
      data: {
        tripId: trip.id,
        clearedUserId,
        screen: `keepers://trips/${trip.id}`,
      },
      idempotencyKey: `convoy.support_cleared:${trip.id}:${clearedUserId}:${Date.now()}`,
    });
  } catch (err) {
    console.warn(
      '[convoy] support cleared notification failed',
      err instanceof Error ? err.message : err,
    );
  }
}

async function getConvoy(tripId, actor) {
  const trip = await getTripRow(null, tripId);
  if (!trip) throw new AppError(404, 'NOT_FOUND', 'Trip not found');

  let rows = await loadConvoyRows(null, tripId);
  if (!rows.length && trip.organizer_id) {
    const synced = await syncConvoyForTrip(tripId);
    rows = synced.rows;
    if (synced.clearedSupport?.cleared && synced.clearedSupport.notify) {
      await notifySupportCleared(trip, synced.clearedSupport.userId);
    }
  } else {
    // Soft sync: keep leader aligned without full rewrite on every read
    if (
      trip.organizer_id &&
      !rows.some(
        (r) => r.trip_role === 'leader' && r.user_id === trip.organizer_id,
      )
    ) {
      const synced = await syncConvoyForTrip(tripId);
      rows = synced.rows;
    }
  }

  const payload = buildConvoyPayload(trip, rows, actor?.id || null);
  payload.canManage = canManageTripConvoy(trip, actor);

  // Eligible support candidates for managers
  if (payload.canManage) {
    const candidates = await query(
      `SELECT mp.id, mp.first_name, mp.last_name, mp.username, mp.avatar_url,
              ml.display_name AS membership_display_name,
              ml.code AS membership_code,
              ml.rank AS membership_rank,
              tr.status AS registration_status,
              mp.status AS profile_status,
              COALESCE(
                (
                  SELECT array_agg(r.code)
                  FROM user_roles ur
                  JOIN roles r ON r.id = ur.role_id
                  WHERE ur.user_id = mp.id
                    AND r.code = ANY($2::text[])
                ),
                ARRAY[]::text[]
              ) AS club_roles
       FROM trip_registrations tr
       JOIN member_profiles mp ON mp.id = tr.user_id
       LEFT JOIN membership_levels ml ON ml.id = mp.membership_level_id
       WHERE tr.trip_id = $1
         AND tr.status = $3
         AND mp.id IS DISTINCT FROM $4
         AND EXISTS (
           SELECT 1 FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = mp.id AND r.code = ANY($2::text[])
         )
       ORDER BY mp.first_name, mp.last_name`,
      [
        tripId,
        SUPPORT_ROLE_CODES,
        ACTIVE_REG_STATUS,
        trip.organizer_id,
      ],
    );
    payload.supportCandidates = candidates.rows.map((r) =>
      mapMemberRow({ ...r, user_id: r.id }),
    );
  }

  return payload;
}

async function putConvoy(tripId, body, actor, req) {
  const normalized = normalizeConvoyPutPayload(body);

  const result = await withTransaction(async (client) => {
    const trip = await lockTrip(client, tripId);
    assertCanManageTripConvoy(trip, actor);

    await upsertLeader(client, tripId, trip.organizer_id);

    const existingRows = await loadConvoyRows(client, tripId);
    const currentVersion = convoyVersionFromRows(existingRows);
    if (
      normalized.expectedVersion &&
      currentVersion &&
      normalized.expectedVersion !== currentVersion
    ) {
      throw new AppError(
        409,
        'CONVOY_VERSION_CONFLICT',
        'Convoy was updated by someone else. Refresh and try again.',
      );
    }

    if (normalized.supportUserId !== undefined) {
      await setSupport(client, tripId, normalized.supportUserId);
    } else {
      await clearIneligibleSupport(client, tripId, { notify: false });
    }

    await replaceDrivers(client, tripId, normalized.driverUserIds);

    const rows = await loadConvoyRows(client, tripId);
    return { trip, rows };
  });

  await writeAudit({
    actorId: actor.id,
    action: 'trip.convoy.update',
    entityType: 'trip_convoy_positions',
    entityId: tripId,
    metadata: {
      supportUserId: normalized.supportUserId,
      driverCount: normalized.driverUserIds.length,
    },
    req,
  });

  cachePresets.trip('trip.convoy.update');

  // Return full GET-shaped payload (includes support candidates for editors)
  return getConvoy(tripId, actor);
}

/**
 * Called after registration status changes. client optional (same txn).
 */
async function onRegistrationStatusChange(tripId, userId, nextStatus, client = null) {
  const run = async (tx) => {
    const trip = await lockTrip(tx, tripId);
    await upsertLeader(tx, tripId, trip.organizer_id);

    if (nextStatus === ACTIVE_REG_STATUS) {
      const existing = await tx.query(
        `SELECT trip_role FROM trip_convoy_positions
         WHERE trip_id = $1 AND user_id = $2`,
        [tripId, userId],
      );
      if (!existing.rows[0] && userId !== trip.organizer_id) {
        // Append as driver; renumber preserves others
        await renumberDriversPreservingOrder(tx, tripId);
      } else {
        await renumberDriversPreservingOrder(tx, tripId);
      }
    } else {
      // Inactive: remove from convoy (except keep leader row for organizer)
      if (userId === trip.organizer_id) {
        await tx.query(
          `DELETE FROM trip_convoy_positions
           WHERE trip_id = $1 AND user_id = $2 AND trip_role <> 'leader'`,
          [tripId, userId],
        );
      } else {
        await tx.query(
          `DELETE FROM trip_convoy_positions WHERE trip_id = $1 AND user_id = $2`,
          [tripId, userId],
        );
      }
      const cleared = await clearIneligibleSupport(tx, tripId, { notify: true });
      await renumberDriversPreservingOrder(tx, tripId);
      return { trip, clearedSupport: cleared };
    }

    return { trip, clearedSupport: { cleared: false } };
  };

  let outcome;
  if (client) {
    outcome = await run(client);
  } else {
    outcome = await withTransaction(run);
  }

  if (outcome.clearedSupport?.cleared && outcome.clearedSupport.notify) {
    await notifySupportCleared(outcome.trip, outcome.clearedSupport.userId);
  }

  return outcome;
}

async function onOrganizerChanged(tripId, previousOrganizerId, nextOrganizerId, client = null) {
  const run = async (tx) => {
    const trip = await lockTrip(tx, tripId);
    await upsertLeader(tx, tripId, nextOrganizerId || trip.organizer_id);

    // Previous organizer: if still registered and not support, become driver
    if (
      previousOrganizerId &&
      previousOrganizerId !== nextOrganizerId
    ) {
      const stillLeader = await tx.query(
        `SELECT 1 FROM trip_convoy_positions
         WHERE trip_id = $1 AND user_id = $2 AND trip_role = 'leader'`,
        [tripId, previousOrganizerId],
      );
      if (!stillLeader.rows[0]) {
        const registered = await isActivelyRegistered(
          tx,
          tripId,
          previousOrganizerId,
        );
        if (registered) {
          const asSupport = await tx.query(
            `SELECT 1 FROM trip_convoy_positions
             WHERE trip_id = $1 AND user_id = $2 AND trip_role = 'support'`,
            [tripId, previousOrganizerId],
          );
          if (!asSupport.rows[0]) {
            // Will be picked up by renumber
          }
        }
      }
    }

    await clearIneligibleSupport(tx, tripId, { notify: false });
    await renumberDriversPreservingOrder(tx, tripId);
    return trip;
  };

  if (client) return run(client);
  return withTransaction(run);
}

module.exports = {
  ACTIVE_REG_STATUS,
  SUPPORT_ROLE_CODES,
  assertSequentialDriverPositions,
  normalizeConvoyPutPayload,
  canManageTripConvoy,
  getConvoy,
  putConvoy,
  syncConvoyForTrip,
  onRegistrationStatusChange,
  onOrganizerChanged,
  buildConvoyPayload,
  convoyVersionFromRows,
};

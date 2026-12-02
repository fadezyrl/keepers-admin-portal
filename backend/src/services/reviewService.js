const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { hasPermission } = require('../middleware/auth');

const SCORE_KEYS = [
  'leadership',
  'communication',
  'safetyManagement',
  'drivingGuidance',
  'overallPerformance',
];

const SCORE_COLUMNS = {
  leadership: 'leadership',
  communication: 'communication',
  safetyManagement: 'safety_management',
  drivingGuidance: 'driving_guidance',
  overallPerformance: 'overall_performance',
};

function round1(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function clampScore(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 5) {
    throw new AppError(400, 'INVALID_SCORE', `${label} must be an integer from 1 to 5`);
  }
  return n;
}

function mapReviewer(row) {
  return {
    id: row.reviewer_id,
    name: `${row.reviewer_first_name || ''} ${row.reviewer_last_name || ''}`.trim() || 'Member',
    username: row.reviewer_username || null,
    avatar: row.reviewer_avatar || null,
  };
}

function mapTripReview(row, { includeModeration = false } = {}) {
  const base = {
    id: row.id,
    tripId: row.trip_id,
    overallRating: Number(row.overall_rating),
    comment: row.comment || null,
    highlights: row.highlights || null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewer: mapReviewer(row),
  };
  if (includeModeration) {
    base.hiddenAt = row.hidden_at || null;
    base.hiddenBy = row.hidden_by || null;
    base.hideReason = row.hide_reason || null;
  }
  return base;
}

function mapMarshallReview(row, { includeModeration = false } = {}) {
  const base = {
    id: row.id,
    tripId: row.trip_id,
    marshallId: row.marshall_id,
    marshallName:
      `${row.marshall_first_name || ''} ${row.marshall_last_name || ''}`.trim() || null,
    scores: {
      leadership: Number(row.leadership),
      communication: Number(row.communication),
      safetyManagement: Number(row.safety_management),
      drivingGuidance: Number(row.driving_guidance),
      overallPerformance: Number(row.overall_performance),
    },
    overallScore: round1(row.overall_score),
    comment: row.comment || null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewer: mapReviewer(row),
  };
  if (includeModeration) {
    base.hiddenAt = row.hidden_at || null;
    base.hiddenBy = row.hidden_by || null;
    base.hideReason = row.hide_reason || null;
  }
  return base;
}

async function loadCompletedTrip(tripId) {
  const res = await query(
    `SELECT id, status, organizer_id, title, trip_date, deleted_at
     FROM trips
     WHERE id = $1`,
    [tripId],
  );
  const trip = res.rows[0];
  if (!trip || trip.deleted_at) {
    throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  }
  if (trip.status !== 'completed') {
    throw new AppError(
      400,
      'TRIP_NOT_COMPLETED',
      'Reviews open only after the adventure is completed',
    );
  }
  return trip;
}

async function assertAttendedReviewer(tripId, reviewerId) {
  const res = await query(
    `SELECT attended, attendance_status
     FROM trip_attendance
     WHERE trip_id = $1 AND user_id = $2`,
    [tripId, reviewerId],
  );
  const row = res.rows[0];
  if (!row || row.attended !== true) {
    throw new AppError(
      403,
      'NOT_ELIGIBLE',
      'Only members who attended this adventure can submit a review',
    );
  }
  return row;
}

/**
 * Reviewable Marshalls: trip organizer (leader) + convoy support + assigned pre-marshalls.
 */
async function listReviewableMarshallIds(tripId, organizerId) {
  const [support, assigned] = await Promise.all([
    query(
      `SELECT user_id
       FROM trip_convoy_positions
       WHERE trip_id = $1 AND trip_role = 'support'`,
      [tripId],
    ),
    query(
      `SELECT user_id
       FROM trip_pre_marshall_assignments
       WHERE trip_id = $1`,
      [tripId],
    ),
  ]);

  const ids = new Set();
  if (organizerId) ids.add(organizerId);
  support.rows.forEach((r) => ids.add(r.user_id));
  assigned.rows.forEach((r) => ids.add(r.user_id));
  return [...ids];
}

async function loadMarshallProfiles(ids) {
  if (!ids.length) return [];
  const res = await query(
    `SELECT mp.id, mp.first_name, mp.last_name, mp.username, mp.avatar_url,
            COALESCE(
              (
                SELECT json_agg(json_build_object('code', r.code, 'name', r.name))
                FROM user_roles ur
                JOIN roles r ON r.id = ur.role_id
                WHERE ur.user_id = mp.id
              ),
              '[]'::json
            ) AS roles
     FROM member_profiles mp
     WHERE mp.id = ANY($1::uuid[])
       AND mp.deleted_at IS NULL
       AND mp.status = 'approved'`,
    [ids],
  );
  return res.rows.map((r) => ({
    id: r.id,
    name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
    username: r.username,
    avatar: r.avatar_url,
    roles: r.roles || [],
  }));
}

async function getReviewEligibility(tripId, actor) {
  const tripRes = await query(
    `SELECT id, status, organizer_id, title, trip_date, deleted_at
     FROM trips WHERE id = $1`,
    [tripId],
  );
  const trip = tripRes.rows[0];
  if (!trip || trip.deleted_at) {
    throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  }

  const attendance = await query(
    `SELECT attended, attendance_status
     FROM trip_attendance
     WHERE trip_id = $1 AND user_id = $2`,
    [tripId, actor.id],
  );
  const att = attendance.rows[0] || null;
  const attended = att?.attended === true;
  const completed = trip.status === 'completed';
  const canReviewTrip = completed && attended;

  const marshallIds = await listReviewableMarshallIds(tripId, trip.organizer_id);
  const marshalls = (await loadMarshallProfiles(marshallIds)).filter(
    (m) => m.id !== actor.id,
  );

  const [myTripReview, myMarshallReviews, supportRow, assignedRows] =
    await Promise.all([
      query(
        `SELECT id, overall_rating, comment, highlights, status, created_at, updated_at
         FROM trip_reviews
         WHERE trip_id = $1 AND reviewer_id = $2`,
        [tripId, actor.id],
      ),
      query(
        `SELECT id, marshall_id, status
         FROM marshall_reviews
         WHERE trip_id = $1 AND reviewer_id = $2`,
        [tripId, actor.id],
      ),
      query(
        `SELECT user_id FROM trip_convoy_positions
         WHERE trip_id = $1 AND trip_role = 'support'`,
        [tripId],
      ),
      query(
        `SELECT user_id FROM trip_pre_marshall_assignments WHERE trip_id = $1`,
        [tripId],
      ),
    ]);

  const supportId = supportRow.rows[0]?.user_id || null;
  const assignedIds = new Set(assignedRows.rows.map((r) => r.user_id));
  const reviewedMarshallIds = new Set(
    myMarshallReviews.rows.map((r) => r.marshall_id),
  );

  return {
    tripId,
    tripStatus: trip.status,
    tripTitle: trip.title,
    tripDate: trip.trip_date,
    completed,
    attended,
    attendanceStatus: att?.attendance_status || null,
    canReviewTrip,
    myTripReview: myTripReview.rows[0]
      ? {
          id: myTripReview.rows[0].id,
          overallRating: Number(myTripReview.rows[0].overall_rating),
          comment: myTripReview.rows[0].comment || null,
          highlights: myTripReview.rows[0].highlights || null,
          status: myTripReview.rows[0].status,
          createdAt: myTripReview.rows[0].created_at,
          updatedAt: myTripReview.rows[0].updated_at,
        }
      : null,
    marshalls: marshalls.map((m) => ({
      ...m,
      roleLabel:
        m.id === trip.organizer_id
          ? 'Trip Marshall'
          : m.id === supportId
            ? 'Support Marshall'
            : assignedIds.has(m.id)
              ? 'Pre-Marshall'
              : 'Marshall',
      alreadyReviewed: reviewedMarshallIds.has(m.id),
      canReview: canReviewTrip && !reviewedMarshallIds.has(m.id),
    })),
  };
}

async function createTripReview(tripId, payload, actor, req) {
  const trip = await loadCompletedTrip(tripId);
  await assertAttendedReviewer(tripId, actor.id);

  const overallRating = clampScore(payload.overallRating ?? payload.rating, 'Overall rating');
  const comment =
    payload.comment != null ? String(payload.comment).trim().slice(0, 2000) : null;
  const highlights =
    payload.highlights != null
      ? String(payload.highlights).trim().slice(0, 500)
      : null;

  const existing = await query(
    `SELECT id FROM trip_reviews WHERE trip_id = $1 AND reviewer_id = $2`,
    [tripId, actor.id],
  );
  if (existing.rows[0] && payload.allowUpdate !== true) {
    throw new AppError(
      409,
      'ALREADY_REVIEWED',
      'You have already reviewed this adventure',
    );
  }

  const review = await withTransaction(async (client) => {
    let row;
    let action = 'create';
    let previous = null;

    if (existing.rows[0] && payload.allowUpdate === true) {
      const prev = await client.query(`SELECT * FROM trip_reviews WHERE id = $1`, [
        existing.rows[0].id,
      ]);
      previous = prev.rows[0];
      action = 'update';
      const updated = await client.query(
        `UPDATE trip_reviews SET
           overall_rating = $1,
           comment = $2,
           highlights = $3,
           updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [overallRating, comment, highlights, existing.rows[0].id],
      );
      row = updated.rows[0];
    } else {
      const inserted = await client.query(
        `INSERT INTO trip_reviews (
           trip_id, reviewer_id, overall_rating, comment, highlights
         ) VALUES ($1,$2,$3,$4,$5)
         RETURNING *`,
        [tripId, actor.id, overallRating, comment, highlights],
      );
      row = inserted.rows[0];
    }

    await client.query(
      `INSERT INTO trip_review_history (
         review_id, changed_by, action, previous_payload, new_payload, reason
       ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6)`,
      [
        row.id,
        actor.id,
        action,
        previous ? JSON.stringify(previous) : null,
        JSON.stringify(row),
        payload.reason || null,
      ],
    );

    return row;
  });

  await writeAudit({
    actorId: actor.id,
    action: existing.rows[0] ? 'trip_review.update' : 'trip_review.create',
    entityType: 'trip_review',
    entityId: review.id,
    metadata: { tripId, overallRating },
    req,
  });

  const detail = await query(
    `SELECT tr.*,
            mp.first_name AS reviewer_first_name,
            mp.last_name AS reviewer_last_name,
            mp.username AS reviewer_username,
            mp.avatar_url AS reviewer_avatar
     FROM trip_reviews tr
     JOIN member_profiles mp ON mp.id = tr.reviewer_id
     WHERE tr.id = $1`,
    [review.id],
  );

  return {
    ...mapTripReview(detail.rows[0]),
    tripTitle: trip.title,
  };
}

async function listTripReviews(tripId, actor, { page = 1, limit = 20 } = {}) {
  const tripRes = await query(
    `SELECT id, deleted_at FROM trips WHERE id = $1`,
    [tripId],
  );
  if (!tripRes.rows[0] || tripRes.rows[0].deleted_at) {
    throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  }

  const isModerator = hasPermission(actor, 'reviews.moderate');
  const offset = (Math.max(1, page) - 1) * Math.min(50, Math.max(1, limit));
  const safeLimit = Math.min(50, Math.max(1, limit));

  const res = await query(
    `SELECT tr.*,
            mp.first_name AS reviewer_first_name,
            mp.last_name AS reviewer_last_name,
            mp.username AS reviewer_username,
            mp.avatar_url AS reviewer_avatar
     FROM trip_reviews tr
     JOIN member_profiles mp ON mp.id = tr.reviewer_id
     WHERE tr.trip_id = $1
       AND (
         tr.status = 'published'
         OR tr.reviewer_id = $2
         OR $3::boolean = TRUE
       )
     ORDER BY tr.created_at DESC
     LIMIT $4 OFFSET $5`,
    [tripId, actor.id, isModerator, safeLimit, offset],
  );

  return {
    items: res.rows.map((r) =>
      mapTripReview(r, { includeModeration: isModerator }),
    ),
    page,
    limit: safeLimit,
  };
}

async function getTripReviewSummary(tripId) {
  const res = await query(
    `SELECT
       COUNT(*)::int AS review_count,
       ROUND(AVG(overall_rating)::numeric, 1) AS average_rating
     FROM trip_reviews
     WHERE trip_id = $1 AND status = 'published'`,
    [tripId],
  );
  const row = res.rows[0] || {};
  return {
    tripId,
    reviewCount: Number(row.review_count || 0),
    averageRating: row.average_rating == null ? null : Number(row.average_rating),
  };
}

async function createMarshallReview(tripId, payload, actor, req) {
  const trip = await loadCompletedTrip(tripId);
  await assertAttendedReviewer(tripId, actor.id);

  const marshallId = payload.marshallId || payload.marshall_id;
  if (!marshallId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'marshallId is required');
  }
  if (marshallId === actor.id) {
    throw new AppError(400, 'INVALID', 'Cannot review yourself');
  }

  const allowed = await listReviewableMarshallIds(tripId, trip.organizer_id);
  if (!allowed.includes(marshallId)) {
    throw new AppError(
      400,
      'NOT_ASSIGNED',
      'This member was not a Marshall responsible for this adventure',
    );
  }

  const scores = {};
  for (const key of SCORE_KEYS) {
    const raw =
      payload.scores?.[key] ??
      payload[key] ??
      payload[SCORE_COLUMNS[key]];
    scores[key] = clampScore(raw, key);
  }
  const overallScore =
    SCORE_KEYS.reduce((sum, key) => sum + scores[key], 0) / SCORE_KEYS.length;
  const comment =
    payload.comment != null ? String(payload.comment).trim().slice(0, 2000) : null;

  const existing = await query(
    `SELECT id FROM marshall_reviews
     WHERE trip_id = $1 AND marshall_id = $2 AND reviewer_id = $3`,
    [tripId, marshallId, actor.id],
  );
  if (existing.rows[0] && payload.allowUpdate !== true) {
    throw new AppError(
      409,
      'ALREADY_REVIEWED',
      'You have already reviewed this Marshall for this adventure',
    );
  }

  const review = await withTransaction(async (client) => {
    let row;
    let action = 'create';
    let previous = null;

    if (existing.rows[0] && payload.allowUpdate === true) {
      const prev = await client.query(`SELECT * FROM marshall_reviews WHERE id = $1`, [
        existing.rows[0].id,
      ]);
      previous = prev.rows[0];
      action = 'update';
      const updated = await client.query(
        `UPDATE marshall_reviews SET
           leadership = $1,
           communication = $2,
           safety_management = $3,
           driving_guidance = $4,
           overall_performance = $5,
           overall_score = $6,
           comment = $7,
           updated_at = NOW()
         WHERE id = $8
         RETURNING *`,
        [
          scores.leadership,
          scores.communication,
          scores.safetyManagement,
          scores.drivingGuidance,
          scores.overallPerformance,
          overallScore,
          comment,
          existing.rows[0].id,
        ],
      );
      row = updated.rows[0];
    } else {
      const inserted = await client.query(
        `INSERT INTO marshall_reviews (
           trip_id, marshall_id, reviewer_id,
           leadership, communication, safety_management, driving_guidance,
           overall_performance, overall_score, comment
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          tripId,
          marshallId,
          actor.id,
          scores.leadership,
          scores.communication,
          scores.safetyManagement,
          scores.drivingGuidance,
          scores.overallPerformance,
          overallScore,
          comment,
        ],
      );
      row = inserted.rows[0];
    }

    await client.query(
      `INSERT INTO marshall_review_history (
         review_id, changed_by, action, previous_payload, new_payload, reason
       ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6)`,
      [
        row.id,
        actor.id,
        action,
        previous ? JSON.stringify(previous) : null,
        JSON.stringify(row),
        payload.reason || null,
      ],
    );

    return row;
  });

  await writeAudit({
    actorId: actor.id,
    action: existing.rows[0] ? 'marshall_review.update' : 'marshall_review.create',
    entityType: 'marshall_review',
    entityId: review.id,
    metadata: { tripId, marshallId, overallScore },
    req,
  });

  const detail = await query(
    `SELECT mr.*,
            rp.first_name AS reviewer_first_name,
            rp.last_name AS reviewer_last_name,
            rp.username AS reviewer_username,
            rp.avatar_url AS reviewer_avatar,
            mp.first_name AS marshall_first_name,
            mp.last_name AS marshall_last_name
     FROM marshall_reviews mr
     JOIN member_profiles rp ON rp.id = mr.reviewer_id
     JOIN member_profiles mp ON mp.id = mr.marshall_id
     WHERE mr.id = $1`,
    [review.id],
  );

  return mapMarshallReview(detail.rows[0]);
}

async function listMarshallReviewsForTrip(tripId, actor, { page = 1, limit = 20 } = {}) {
  const tripRes = await query(
    `SELECT id, deleted_at FROM trips WHERE id = $1`,
    [tripId],
  );
  if (!tripRes.rows[0] || tripRes.rows[0].deleted_at) {
    throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  }

  const isModerator = hasPermission(actor, 'reviews.moderate');
  const offset = (Math.max(1, page) - 1) * Math.min(50, Math.max(1, limit));
  const safeLimit = Math.min(50, Math.max(1, limit));

  const res = await query(
    `SELECT mr.*,
            rp.first_name AS reviewer_first_name,
            rp.last_name AS reviewer_last_name,
            rp.username AS reviewer_username,
            rp.avatar_url AS reviewer_avatar,
            mp.first_name AS marshall_first_name,
            mp.last_name AS marshall_last_name
     FROM marshall_reviews mr
     JOIN member_profiles rp ON rp.id = mr.reviewer_id
     JOIN member_profiles mp ON mp.id = mr.marshall_id
     WHERE mr.trip_id = $1
       AND (
         mr.status = 'published'
         OR mr.reviewer_id = $2
         OR mr.marshall_id = $2
         OR $3::boolean = TRUE
       )
     ORDER BY mr.created_at DESC
     LIMIT $4 OFFSET $5`,
    [tripId, actor.id, isModerator, safeLimit, offset],
  );

  return {
    items: res.rows.map((r) =>
      mapMarshallReview(r, { includeModeration: isModerator }),
    ),
    page,
    limit: safeLimit,
  };
}

async function getMarshallReviewSummaryForTrip(tripId) {
  const res = await query(
    `SELECT
       COUNT(*)::int AS review_count,
       ROUND(AVG(overall_score)::numeric, 1) AS average_score,
       ROUND(AVG(leadership)::numeric, 1) AS leadership,
       ROUND(AVG(communication)::numeric, 1) AS communication,
       ROUND(AVG(safety_management)::numeric, 1) AS safety_management,
       ROUND(AVG(driving_guidance)::numeric, 1) AS driving_guidance,
       ROUND(AVG(overall_performance)::numeric, 1) AS overall_performance
     FROM marshall_reviews
     WHERE trip_id = $1 AND status = 'published'`,
    [tripId],
  );
  const row = res.rows[0] || {};
  return {
    tripId,
    reviewCount: Number(row.review_count || 0),
    averageScore: row.average_score == null ? null : Number(row.average_score),
    dimensions: {
      leadership: row.leadership == null ? null : Number(row.leadership),
      communication: row.communication == null ? null : Number(row.communication),
      safetyManagement:
        row.safety_management == null ? null : Number(row.safety_management),
      drivingGuidance:
        row.driving_guidance == null ? null : Number(row.driving_guidance),
      overallPerformance:
        row.overall_performance == null ? null : Number(row.overall_performance),
    },
  };
}

async function getMarshallPublicReviews(marshallId, actor, { page = 1, limit = 20 } = {}) {
  const profile = await query(
    `SELECT id, first_name, last_name, username, avatar_url, status, deleted_at
     FROM member_profiles WHERE id = $1`,
    [marshallId],
  );
  if (!profile.rows[0] || profile.rows[0].deleted_at || profile.rows[0].status !== 'approved') {
    throw new AppError(404, 'NOT_FOUND', 'Member not found');
  }

  const isModerator = hasPermission(actor, 'reviews.moderate');
  const offset = (Math.max(1, page) - 1) * Math.min(50, Math.max(1, limit));
  const safeLimit = Math.min(50, Math.max(1, limit));

  const [summary, list] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS review_count,
         ROUND(AVG(overall_score)::numeric, 1) AS average_score,
         ROUND(AVG(leadership)::numeric, 1) AS leadership,
         ROUND(AVG(communication)::numeric, 1) AS communication,
         ROUND(AVG(safety_management)::numeric, 1) AS safety_management,
         ROUND(AVG(driving_guidance)::numeric, 1) AS driving_guidance,
         ROUND(AVG(overall_performance)::numeric, 1) AS overall_performance
       FROM marshall_reviews
       WHERE marshall_id = $1 AND status = 'published'`,
      [marshallId],
    ),
    query(
      `SELECT mr.*,
              rp.first_name AS reviewer_first_name,
              rp.last_name AS reviewer_last_name,
              rp.username AS reviewer_username,
              rp.avatar_url AS reviewer_avatar,
              mp.first_name AS marshall_first_name,
              mp.last_name AS marshall_last_name,
              t.title AS trip_title,
              t.trip_date
       FROM marshall_reviews mr
       JOIN member_profiles rp ON rp.id = mr.reviewer_id
       JOIN member_profiles mp ON mp.id = mr.marshall_id
       JOIN trips t ON t.id = mr.trip_id
       WHERE mr.marshall_id = $1
         AND t.deleted_at IS NULL
         AND (
           mr.status = 'published'
           OR mr.reviewer_id = $2
           OR mr.marshall_id = $2
           OR $3::boolean = TRUE
         )
       ORDER BY mr.created_at DESC
       LIMIT $4 OFFSET $5`,
      [marshallId, actor.id, isModerator, safeLimit, offset],
    ),
  ]);

  const s = summary.rows[0] || {};
  return {
    marshall: {
      id: profile.rows[0].id,
      name: `${profile.rows[0].first_name || ''} ${profile.rows[0].last_name || ''}`.trim(),
      username: profile.rows[0].username,
      avatar: profile.rows[0].avatar_url,
    },
    summary: {
      reviewCount: Number(s.review_count || 0),
      averageScore: s.average_score == null ? null : Number(s.average_score),
      dimensions: {
        leadership: s.leadership == null ? null : Number(s.leadership),
        communication: s.communication == null ? null : Number(s.communication),
        safetyManagement:
          s.safety_management == null ? null : Number(s.safety_management),
        drivingGuidance:
          s.driving_guidance == null ? null : Number(s.driving_guidance),
        overallPerformance:
          s.overall_performance == null ? null : Number(s.overall_performance),
      },
    },
    items: list.rows.map((r) => ({
      ...mapMarshallReview(r, { includeModeration: isModerator }),
      tripTitle: r.trip_title,
      tripDate: r.trip_date,
    })),
    page,
    limit: safeLimit,
  };
}

async function moderateTripReview(reviewId, payload, actor, req) {
  if (!hasPermission(actor, 'reviews.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot moderate reviews');
  }
  const action = payload.action === 'restore' ? 'restore' : 'hide';
  const reason = String(payload.reason || '').trim();
  if (reason.length < 3) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Moderation reason is required');
  }

  const existing = await query(`SELECT * FROM trip_reviews WHERE id = $1`, [reviewId]);
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Review not found');
  const row = existing.rows[0];

  const nextStatus = action === 'hide' ? 'hidden' : 'published';
  const updated = await withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE trip_reviews SET
         status = $1,
         hidden_at = CASE WHEN $1 = 'hidden' THEN NOW() ELSE NULL END,
         hidden_by = CASE WHEN $1 = 'hidden' THEN $2 ELSE NULL END,
         hide_reason = CASE WHEN $1 = 'hidden' THEN $3 ELSE NULL END,
         updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [nextStatus, actor.id, reason, reviewId],
    );
    await client.query(
      `INSERT INTO trip_review_history (
         review_id, changed_by, action, previous_payload, new_payload, reason
       ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6)`,
      [
        reviewId,
        actor.id,
        action,
        JSON.stringify(row),
        JSON.stringify(result.rows[0]),
        reason,
      ],
    );
    return result.rows[0];
  });

  await writeAudit({
    actorId: actor.id,
    action: `trip_review.${action}`,
    entityType: 'trip_review',
    entityId: reviewId,
    metadata: { reason, previousStatus: row.status, nextStatus },
    req,
  });

  return { id: updated.id, status: updated.status };
}

async function moderateMarshallReview(reviewId, payload, actor, req) {
  if (!hasPermission(actor, 'reviews.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot moderate reviews');
  }
  const action = payload.action === 'restore' ? 'restore' : 'hide';
  const reason = String(payload.reason || '').trim();
  if (reason.length < 3) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Moderation reason is required');
  }

  const existing = await query(`SELECT * FROM marshall_reviews WHERE id = $1`, [
    reviewId,
  ]);
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Review not found');
  const row = existing.rows[0];
  const nextStatus = action === 'hide' ? 'hidden' : 'published';

  const updated = await withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE marshall_reviews SET
         status = $1,
         hidden_at = CASE WHEN $1 = 'hidden' THEN NOW() ELSE NULL END,
         hidden_by = CASE WHEN $1 = 'hidden' THEN $2 ELSE NULL END,
         hide_reason = CASE WHEN $1 = 'hidden' THEN $3 ELSE NULL END,
         updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [nextStatus, actor.id, reason, reviewId],
    );
    await client.query(
      `INSERT INTO marshall_review_history (
         review_id, changed_by, action, previous_payload, new_payload, reason
       ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6)`,
      [
        reviewId,
        actor.id,
        action,
        JSON.stringify(row),
        JSON.stringify(result.rows[0]),
        reason,
      ],
    );
    return result.rows[0];
  });

  await writeAudit({
    actorId: actor.id,
    action: `marshall_review.${action}`,
    entityType: 'marshall_review',
    entityId: reviewId,
    metadata: { reason, previousStatus: row.status, nextStatus },
    req,
  });

  return { id: updated.id, status: updated.status };
}

async function listAdminTripReviews({
  status = 'all',
  tripId = null,
  page = 1,
  limit = 30,
} = {}) {
  const clauses = [];
  const params = [];
  if (status && status !== 'all') {
    params.push(status);
    clauses.push(`tr.status = $${params.length}`);
  }
  if (tripId) {
    params.push(tripId);
    clauses.push(`tr.trip_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(100, Math.max(1, limit));
  const offset = (Math.max(1, page) - 1) * safeLimit;
  params.push(safeLimit, offset);

  const res = await query(
    `SELECT tr.*,
            mp.first_name AS reviewer_first_name,
            mp.last_name AS reviewer_last_name,
            mp.username AS reviewer_username,
            mp.avatar_url AS reviewer_avatar,
            t.title AS trip_title,
            t.trip_date
     FROM trip_reviews tr
     JOIN member_profiles mp ON mp.id = tr.reviewer_id
     JOIN trips t ON t.id = tr.trip_id
     ${where}
     ORDER BY tr.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((r) => ({
      ...mapTripReview(r, { includeModeration: true }),
      tripTitle: r.trip_title,
      tripDate: r.trip_date,
    })),
    page,
    limit: safeLimit,
  };
}

async function listAdminMarshallReviews({
  status = 'all',
  tripId = null,
  marshallId = null,
  page = 1,
  limit = 30,
} = {}) {
  const clauses = [];
  const params = [];
  if (status && status !== 'all') {
    params.push(status);
    clauses.push(`mr.status = $${params.length}`);
  }
  if (tripId) {
    params.push(tripId);
    clauses.push(`mr.trip_id = $${params.length}`);
  }
  if (marshallId) {
    params.push(marshallId);
    clauses.push(`mr.marshall_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(100, Math.max(1, limit));
  const offset = (Math.max(1, page) - 1) * safeLimit;
  params.push(safeLimit, offset);

  const res = await query(
    `SELECT mr.*,
            rp.first_name AS reviewer_first_name,
            rp.last_name AS reviewer_last_name,
            rp.username AS reviewer_username,
            rp.avatar_url AS reviewer_avatar,
            mp.first_name AS marshall_first_name,
            mp.last_name AS marshall_last_name,
            t.title AS trip_title,
            t.trip_date
     FROM marshall_reviews mr
     JOIN member_profiles rp ON rp.id = mr.reviewer_id
     JOIN member_profiles mp ON mp.id = mr.marshall_id
     JOIN trips t ON t.id = mr.trip_id
     ${where}
     ORDER BY mr.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((r) => ({
      ...mapMarshallReview(r, { includeModeration: true }),
      tripTitle: r.trip_title,
      tripDate: r.trip_date,
    })),
    page,
    limit: safeLimit,
  };
}

async function getTripReviewHistory(reviewId, actor) {
  if (!hasPermission(actor, 'reviews.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view moderation history');
  }
  const res = await query(
    `SELECT h.*, mp.first_name, mp.last_name
     FROM trip_review_history h
     JOIN member_profiles mp ON mp.id = h.changed_by
     WHERE h.review_id = $1
     ORDER BY h.created_at DESC`,
    [reviewId],
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      action: r.action,
      reason: r.reason,
      createdAt: r.created_at,
      changedBy: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
    })),
  };
}

async function getMarshallReviewHistory(reviewId, actor) {
  if (!hasPermission(actor, 'reviews.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view moderation history');
  }
  const res = await query(
    `SELECT h.*, mp.first_name, mp.last_name
     FROM marshall_review_history h
     JOIN member_profiles mp ON mp.id = h.changed_by
     WHERE h.review_id = $1
     ORDER BY h.created_at DESC`,
    [reviewId],
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      action: r.action,
      reason: r.reason,
      createdAt: r.created_at,
      changedBy: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
    })),
  };
}

module.exports = {
  SCORE_KEYS,
  getReviewEligibility,
  createTripReview,
  listTripReviews,
  getTripReviewSummary,
  createMarshallReview,
  listMarshallReviewsForTrip,
  getMarshallReviewSummaryForTrip,
  getMarshallPublicReviews,
  moderateTripReview,
  moderateMarshallReview,
  listAdminTripReviews,
  listAdminMarshallReviews,
  getTripReviewHistory,
  getMarshallReviewHistory,
  listReviewableMarshallIds,
  clampScore,
  round1,
};

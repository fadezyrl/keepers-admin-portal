const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { createNotification, notifyMany, listAdminUserIds } = require('./notificationService');
const { presets: cachePresets } = require('./cacheInvalidationService');
const { hasPermission } = require('../middleware/auth');
const { resolveLevelCode } = require('./progressionLevels');
const {
  maybeCreateRolePromotionFromLevel,
  notifyAdminsOfRolePromotion,
} = require('./rolePromotionService');

async function listCriteria({ includeInactive = false } = {}) {
  const res = await query(
    `SELECT id, code, name, description, min_score, max_score,
            display_order, is_active, dimension, created_at, updated_at
     FROM rating_criteria
     WHERE ($1::boolean OR is_active = TRUE)
     ORDER BY display_order, name`,
    [includeInactive],
  );
  return res.rows.map((row) => ({
    ...row,
    minScore: row.min_score,
    maxScore: row.max_score,
    displayOrder: row.display_order,
    isActive: row.is_active,
  }));
}

async function upsertCriterion(payload, actor, req) {
  if (!hasPermission(actor, 'settings.manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot manage rating criteria');
  }

  if (payload.id) {
    const updated = await query(
      `UPDATE rating_criteria SET
         name = COALESCE($1, name),
         description = COALESCE($2, description),
         min_score = COALESCE($3, min_score),
         max_score = COALESCE($4, max_score),
         display_order = COALESCE($5, display_order),
         is_active = COALESCE($6, is_active),
         dimension = COALESCE($7, dimension),
         updated_at = NOW()
       WHERE id = $8 RETURNING *`,
      [
        payload.name ?? null,
        payload.description ?? null,
        payload.minScore ?? null,
        payload.maxScore ?? null,
        payload.displayOrder ?? null,
        payload.isActive ?? null,
        payload.dimension ?? null,
        payload.id,
      ],
    );
    if (!updated.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Criterion not found');
    await writeAudit({
      actorId: actor.id,
      action: 'rating_criteria.update',
      entityType: 'rating_criteria',
      entityId: payload.id,
      req,
    });
    return updated.rows[0];
  }

  const inserted = await query(
    `INSERT INTO rating_criteria (
       code, name, description, min_score, max_score, display_order, is_active, dimension
     )
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, TRUE),$8)
     RETURNING *`,
    [
      payload.code,
      payload.name,
      payload.description || null,
      payload.minScore || 1,
      payload.maxScore || 5,
      payload.displayOrder || 0,
      payload.isActive,
      payload.dimension || null,
    ],
  );

  await writeAudit({
    actorId: actor.id,
    action: 'rating_criteria.create',
    entityType: 'rating_criteria',
    entityId: inserted.rows[0].id,
    req,
  });
  return inserted.rows[0];
}

async function createRating(payload, actor, req) {
  if (!hasPermission(actor, 'ratings.create')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot create ratings');
  }

  const { tripId, memberId, scores, privateFeedback, publicNotes, recommendUpgradeTo } = payload;

  if (memberId === actor.id) {
    throw new AppError(400, 'INVALID', 'Cannot rate yourself');
  }

  const tripRes = await query(
    `SELECT id, organizer_id, status FROM trips WHERE id = $1 AND deleted_at IS NULL`,
    [tripId],
  );
  const trip = tripRes.rows[0];
  if (!trip) throw new AppError(404, 'NOT_FOUND', 'Trip not found');

  const canManageAll = hasPermission(actor, 'trips.manage');
  const isOrganizer = trip.organizer_id === actor.id;
  if (!canManageAll && !isOrganizer) {
    throw new AppError(403, 'FORBIDDEN', 'Only the drive organizer or admin can rate participants');
  }

  const attendance = await query(
    `SELECT attended FROM trip_attendance WHERE trip_id = $1 AND user_id = $2`,
    [tripId, memberId],
  );
  if (!attendance.rows[0] || attendance.rows[0].attended !== true) {
    throw new AppError(
      400,
      'NOT_ELIGIBLE',
      'Member must have verified attendance before they can be rated',
    );
  }

  const criteria = await listCriteria();
  const criteriaById = new Map(criteria.map((c) => [c.id, c]));
  const criteriaByCode = new Map(criteria.map((c) => [c.code, c]));

  if (!Array.isArray(scores) || scores.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'At least one criterion score is required');
  }

  const normalized = scores.map((s) => {
    const criterion =
      (s.criterionId && criteriaById.get(s.criterionId)) ||
      (s.code && criteriaByCode.get(s.code));
    if (!criterion) throw new AppError(400, 'INVALID_CRITERION', 'Unknown rating criterion');
    const score = Number(s.score);
    if (score < criterion.min_score || score > criterion.max_score) {
      throw new AppError(400, 'INVALID_SCORE', `Score out of range for ${criterion.name}`);
    }
    return { criterionId: criterion.id, score };
  });

  const overall =
    normalized.reduce((sum, s) => sum + s.score, 0) / normalized.length;

  const rating = await withTransaction(async (client) => {
    let ratingRow = null;

    if (payload.allowUpdate === true) {
      const updated = await client.query(
        `INSERT INTO trip_ratings (trip_id, member_id, rated_by, overall_score, private_feedback, public_notes)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (trip_id, member_id, rated_by) DO UPDATE SET
           overall_score = EXCLUDED.overall_score,
           private_feedback = EXCLUDED.private_feedback,
           public_notes = EXCLUDED.public_notes,
           updated_at = NOW()
         RETURNING *`,
        [tripId, memberId, actor.id, overall, privateFeedback || null, publicNotes || null],
      );
      ratingRow = updated.rows[0];
    } else {
      const inserted = await client.query(
        `INSERT INTO trip_ratings (trip_id, member_id, rated_by, overall_score, private_feedback, public_notes)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (trip_id, member_id, rated_by) DO NOTHING
         RETURNING *`,
        [tripId, memberId, actor.id, overall, privateFeedback || null, publicNotes || null],
      );
      if (!inserted.rows[0]) {
        throw new AppError(
          409,
          'ALREADY_RATED',
          'This member has already been rated for this drive',
        );
      }
      ratingRow = inserted.rows[0];
    }

    const ratingId = ratingRow.id;
    await client.query(`DELETE FROM trip_rating_scores WHERE rating_id = $1`, [ratingId]);

    for (const s of normalized) {
      await client.query(
        `INSERT INTO trip_rating_scores (rating_id, criterion_id, score) VALUES ($1,$2,$3)`,
        [ratingId, s.criterionId, s.score],
      );
    }

    let upgradeRequest = null;
    const wantsUpgrade =
      Boolean(recommendUpgradeTo) ||
      payload.recommendUpgrade === true ||
      payload.recommendUpgrade === 'true';

    if (wantsUpgrade) {
      if (!hasPermission(actor, 'upgrades.recommend')) {
        throw new AppError(403, 'FORBIDDEN', 'Cannot recommend upgrades');
      }

      const member = await client.query(
        `SELECT mp.membership_level_id, ml.rank AS current_rank, ml.code AS current_code
         FROM member_profiles mp
         LEFT JOIN membership_levels ml ON ml.id = mp.membership_level_id
         WHERE mp.id = $1
         FOR UPDATE OF mp`,
        [memberId],
      );
      if (!member.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Member not found');
      }

      const pending = await client.query(
        `SELECT id FROM membership_upgrade_requests
         WHERE member_id = $1 AND status = 'pending'`,
        [memberId],
      );
      if (pending.rows[0]) {
        throw new AppError(
          409,
          'PENDING_UPGRADE_EXISTS',
          'This member already has a pending upgrade recommendation',
        );
      }

      const currentRank = Number(member.rows[0].current_rank);
      if (!Number.isFinite(currentRank)) {
        throw new AppError(
          400,
          'NO_CURRENT_LEVEL',
          'Member has no driving level assigned; Admin must set Junior 1 first',
        );
      }

      const nextLevel = await client.query(
        `SELECT id, code, name, display_name, rank, min_completed_trips,
                rank_group, level_number
         FROM membership_levels
         WHERE is_active = TRUE AND rank = $1`,
        [currentRank + 1],
      );
      if (!nextLevel.rows[0]) {
        throw new AppError(
          400,
          'MAX_LEVEL',
          'Member is already at the highest driving level',
        );
      }

      const next = nextLevel.rows[0];
      const tripsRes = await client.query(
        `SELECT
           (
             SELECT COUNT(*)::INT
             FROM trip_attendance ta
             JOIN trips t ON t.id = ta.trip_id
             WHERE ta.user_id = $1
               AND ta.attended = TRUE
               AND t.status = 'completed'
               AND t.deleted_at IS NULL
           ) AS completed_trips`,
        [memberId],
      );
      const completedTrips = Number(tripsRes.rows[0]?.completed_trips || 0);
      const minTrips = Number(next.min_completed_trips || 0);
      if (minTrips > 0 && completedTrips < minTrips) {
        throw new AppError(
          400,
          'INELIGIBLE_TRIPS',
          `Member needs ${minTrips} completed drives before ${
            next.display_name || next.name
          } (currently ${completedTrips})`,
        );
      }

      // If Ranger named a level, it must be exactly the next sequential level
      if (recommendUpgradeTo && recommendUpgradeTo !== true) {
        const requestedCode = resolveLevelCode(recommendUpgradeTo);
        const allowed =
          requestedCode === next.code ||
          String(recommendUpgradeTo).toLowerCase() === String(next.name).toLowerCase() ||
          String(recommendUpgradeTo).toLowerCase() ===
            String(next.display_name || '').toLowerCase();
        if (!allowed) {
          throw new AppError(
            400,
            'SKIP_NOT_ALLOWED',
            `Only the next level can be recommended: ${next.display_name || next.name}`,
          );
        }
      }

      const upgrade = await client.query(
        `INSERT INTO membership_upgrade_requests (
           member_id, from_level_id, to_level_id, recommended_by, trip_id, rating_id, recommendation_notes, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')
         RETURNING *`,
        [
          memberId,
          member.rows[0]?.membership_level_id || null,
          nextLevel.rows[0].id,
          actor.id,
          tripId,
          ratingId,
          payload.recommendationNotes || null,
        ],
      );
      upgradeRequest = upgrade.rows[0];
    }

    return { rating: ratingRow, upgradeRequest };
  });

  await writeAudit({
    actorId: actor.id,
    action: 'rating.create',
    entityType: 'trip_ratings',
    entityId: rating.rating.id,
    metadata: { tripId, memberId, recommendUpgradeTo: recommendUpgradeTo || null },
    req,
  });

  await createNotification({
    userId: memberId,
    type: 'upgrade',
    title: 'You received a trip rating',
    body: 'A Ranger rated your performance on a recent drive.',
    data: {
      tripId,
      ratingId: rating.rating.id,
      screen: `keepers://progress/trips/${tripId}`,
    },
    idempotencyKey: `rating.create:${rating.rating.id}`,
  });

  if (rating.upgradeRequest) {
    const adminIds = await listAdminUserIds();
    await notifyMany(
      adminIds.filter((id) => id !== actor.id),
      {
        type: 'upgrade',
        title: 'Upgrade recommendation pending',
        body: 'A Ranger recommended a driving-level upgrade for review.',
        data: {
          upgradeRequestId: rating.upgradeRequest.id,
          tripId,
          memberId,
          screen: 'keepers://notifications',
        },
        idempotencyKey: `upgrade.recommend:${rating.upgradeRequest.id}`,
      },
    );
    await createNotification({
      userId: memberId,
      type: 'upgrade',
      title: 'Promotion request submitted',
      body: 'A Ranger recommended you for the next driving level. Admin review is pending.',
      data: {
        upgradeRequestId: rating.upgradeRequest.id,
        tripId,
        screen: 'keepers://progress',
      },
      idempotencyKey: `upgrade.recommend.member:${rating.upgradeRequest.id}`,
    });
  }

  return rating;
}

async function listUpgradeRequests({
  status = 'pending',
  page = 1,
  limit = 20,
  recommendedBy = null,
} = {}) {
  const params = [];
  const where = [];
  if (status && status !== 'all') {
    params.push(status);
    where.push(`ur.status = $${params.length}`);
  }
  if (recommendedBy) {
    params.push(recommendedBy);
    where.push(`ur.recommended_by = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  params.push(limit, (page - 1) * limit);

  const res = await query(
    `SELECT ur.*,
            mp.first_name AS member_first_name, mp.last_name AS member_last_name, mp.username AS member_username,
            rb.first_name AS recommender_first_name, rb.last_name AS recommender_last_name,
            COALESCE(fl.display_name, fl.name) AS from_level_name,
            COALESCE(tl.display_name, tl.name) AS to_level_name,
            tl.code AS to_level_code, fl.code AS from_level_code,
            t.title AS trip_title
     FROM membership_upgrade_requests ur
     JOIN member_profiles mp ON mp.id = ur.member_id
     JOIN member_profiles rb ON rb.id = ur.recommended_by
     LEFT JOIN membership_levels fl ON fl.id = ur.from_level_id
     JOIN membership_levels tl ON tl.id = ur.to_level_id
     LEFT JOIN trips t ON t.id = ur.trip_id
     ${whereSql}
     ORDER BY ur.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return res.rows;
}

async function listMyUpgradeRecommendations(actor, { status = 'all', page = 1, limit = 50 } = {}) {
  if (!hasPermission(actor, 'upgrades.recommend') && !hasPermission(actor, 'upgrades.review')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view upgrade recommendations');
  }
  return listUpgradeRequests({
    status,
    page,
    limit,
    recommendedBy: actor.id,
  });
}

async function reviewUpgradeRequest(id, { decision, decisionNotes }, actor, req) {
  if (!hasPermission(actor, 'upgrades.review')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot review upgrade requests');
  }

  if (!['approved', 'rejected'].includes(decision)) {
    throw new AppError(400, 'INVALID_DECISION', 'Decision must be approved or rejected');
  }

  const existing = await query(`SELECT * FROM membership_upgrade_requests WHERE id = $1`, [id]);
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Upgrade request not found');
  const reqRow = existing.rows[0];

  if (reqRow.status !== 'pending') {
    throw new AppError(409, 'ALREADY_REVIEWED', 'Request already reviewed');
  }

  // Ranger must never approve their own recommendation
  if (reqRow.recommended_by === actor.id) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot review your own upgrade recommendation');
  }

  let rolePromotion = null;
  let approvedToLevel = null;

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE membership_upgrade_requests SET
         status = $1, reviewed_by = $2, reviewed_at = NOW(), decision_notes = $3,
         updated_at = NOW()
       WHERE id = $4 AND status = 'pending'`,
      [decision, actor.id, decisionNotes || null, id],
    );

    if (decision === 'approved') {
      const member = await client.query(
        `SELECT membership_level_id FROM member_profiles WHERE id = $1 FOR UPDATE`,
        [reqRow.member_id],
      );

      const currentLevelId = member.rows[0]?.membership_level_id || null;
      if (currentLevelId && reqRow.from_level_id && currentLevelId !== reqRow.from_level_id) {
        throw new AppError(
          409,
          'LEVEL_CHANGED',
          'Member level changed since recommendation; reject and re-recommend',
        );
      }

      const toLevel = await client.query(
        `SELECT id, code, name, display_name, rank, rank_group, level_number
         FROM membership_levels WHERE id = $1`,
        [reqRow.to_level_id],
      );
      approvedToLevel = toLevel.rows[0] || null;

      if (currentLevelId) {
        const current = await client.query(
          `SELECT rank FROM membership_levels WHERE id = $1`,
          [currentLevelId],
        );
        const expectedRank = Number(current.rows[0]?.rank) + 1;
        if (approvedToLevel && Number(approvedToLevel.rank) !== expectedRank) {
          throw new AppError(
            400,
            'SKIP_NOT_ALLOWED',
            'Approved level must be the next sequential driving level',
          );
        }
      }

      await client.query(
        `UPDATE member_profiles
         SET membership_level_id = $1, last_progression_at = NOW(), updated_at = NOW()
         WHERE id = $2`,
        [reqRow.to_level_id, reqRow.member_id],
      );

      await client.query(
        `INSERT INTO membership_history (
           member_id, from_level_id, to_level_id, change_reason, upgrade_request_id, changed_by
         ) VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          reqRow.member_id,
          currentLevelId,
          reqRow.to_level_id,
          'upgrade_approved',
          id,
          actor.id,
        ],
      );

      if (approvedToLevel) {
        rolePromotion = await maybeCreateRolePromotionFromLevel(client, {
          memberId: reqRow.member_id,
          toLevelCode: approvedToLevel.code,
          upgradeRequestId: id,
          toLevelId: approvedToLevel.id,
        });
      }
    }
  });

  await writeAudit({
    actorId: actor.id,
    action: `upgrade.${decision}`,
    entityType: 'membership_upgrade_requests',
    entityId: id,
    metadata: {
      decisionNotes,
      toLevel: approvedToLevel?.code || null,
      rolePromotionId: rolePromotion?.id || null,
    },
    req,
  });

  const levelLabel = approvedToLevel?.display_name || approvedToLevel?.name || 'next level';
  let celebration = null;

  if (decision === 'approved' && approvedToLevel) {
    const celebrationService = require('./celebrationService');
    let previousLabel = null;
    let previousCode = null;
    if (reqRow.from_level_id) {
      const fromLevel = await query(
        `SELECT code, name, display_name FROM membership_levels WHERE id = $1`,
        [reqRow.from_level_id],
      );
      previousLabel =
        fromLevel.rows[0]?.display_name || fromLevel.rows[0]?.name || null;
      previousCode = fromLevel.rows[0]?.code || null;
    }
    celebration = await celebrationService.awardDrivingUpgradeReward({
      userId: reqRow.member_id,
      upgradeRequestId: id,
      previousLabel,
      previousCode,
      newLabel: levelLabel,
      newCode: approvedToLevel.code,
    });
  }

  await createNotification({
    userId: reqRow.member_id,
    type: 'upgrade',
    title:
      decision === 'approved' ? 'Driving level promoted' : 'Promotion request declined',
    body:
      decision === 'approved'
        ? `Your driving level is now ${levelLabel}.`
        : 'A driving-level upgrade recommendation was not approved.',
    data: {
      upgradeRequestId: id,
      decision,
      celebrationId: celebration?.id || null,
      screen: celebration?.id
        ? `keepers://celebration/${celebration.id}`
        : 'keepers://progress',
    },
    idempotencyKey: `upgrade.review.member:${id}:${decision}`,
  });

  await createNotification({
    userId: reqRow.recommended_by,
    type: 'upgrade',
    title: `Upgrade recommendation ${decision}`,
    body: `Your recommendation was ${decision}.`,
    data: {
      upgradeRequestId: id,
      decision,
      screen: 'keepers://marshall/upgrades',
    },
    idempotencyKey: `upgrade.review.recommender:${id}:${decision}`,
  });

  if (rolePromotion) {
    await notifyAdminsOfRolePromotion(rolePromotion);
    await createNotification({
      userId: reqRow.member_id,
      type: 'upgrade',
      title: 'Club role promotion pending',
      body:
        rolePromotion.requested_role_code === 'marshall'
          ? 'Reaching Ranger driving progression opened a Ranger club-role request for Admin review.'
          : 'Reaching Pre-Ranger driving progression opened a Pre-Ranger club-role request for Admin review.',
      data: {
        rolePromotionRequestId: rolePromotion.id,
        screen: 'keepers://progress',
      },
      idempotencyKey: `role_promo.notify.member:${rolePromotion.id}`,
    });
  }

  cachePresets.rating(`upgrade.${decision}`);
  return query(`SELECT * FROM membership_upgrade_requests WHERE id = $1`, [id]).then(
    (r) => r.rows[0],
  );
}

async function correctRating(ratingId, payload, actor, req) {
  // Controlled correction: Admin only (not Ranger re-submit)
  if (!hasPermission(actor, 'upgrades.review') && !hasPermission(actor, 'trips.manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Only Admins can correct ratings');
  }

  const reason = (payload.reason || '').trim();
  if (reason.length < 3) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Correction reason is required');
  }

  const existing = await query(`SELECT * FROM trip_ratings WHERE id = $1`, [ratingId]);
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Rating not found');
  const row = existing.rows[0];

  const prevScoresRes = await query(
    `SELECT rs.criterion_id AS "criterionId", rc.code, rc.name, rs.score
     FROM trip_rating_scores rs
     JOIN rating_criteria rc ON rc.id = rs.criterion_id
     WHERE rs.rating_id = $1`,
    [ratingId],
  );
  const previousScores = prevScoresRes.rows;

  let normalized = previousScores.map((s) => ({
    criterionId: s.criterionId,
    score: Number(s.score),
  }));

  if (Array.isArray(payload.scores) && payload.scores.length > 0) {
    const criteria = await listCriteria({ includeInactive: true });
    const criteriaById = new Map(criteria.map((c) => [c.id, c]));
    const criteriaByCode = new Map(criteria.map((c) => [c.code, c]));
    normalized = payload.scores.map((s) => {
      const criterion =
        (s.criterionId && criteriaById.get(s.criterionId)) ||
        (s.code && criteriaByCode.get(s.code));
      if (!criterion) throw new AppError(400, 'INVALID_CRITERION', 'Unknown rating criterion');
      const score = Number(s.score);
      if (score < criterion.min_score || score > criterion.max_score) {
        throw new AppError(400, 'INVALID_SCORE', `Score out of range for ${criterion.name}`);
      }
      return { criterionId: criterion.id, score };
    });
  }

  const overall =
    normalized.reduce((sum, s) => sum + s.score, 0) / Math.max(normalized.length, 1);
  const nextPrivate =
    payload.privateFeedback !== undefined ? payload.privateFeedback : row.private_feedback;
  const nextPublic =
    payload.publicNotes !== undefined ? payload.publicNotes : row.public_notes;

  const updated = await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO trip_rating_history (
         rating_id, changed_by,
         previous_overall_score, new_overall_score,
         previous_scores, new_scores,
         previous_private_feedback, new_private_feedback,
         previous_public_notes, new_public_notes,
         reason
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11)`,
      [
        ratingId,
        actor.id,
        row.overall_score,
        overall,
        JSON.stringify(previousScores),
        JSON.stringify(normalized),
        row.private_feedback,
        nextPrivate || null,
        row.public_notes,
        nextPublic || null,
        reason,
      ],
    );

    const result = await client.query(
      `UPDATE trip_ratings SET
         overall_score = $1,
         private_feedback = $2,
         public_notes = $3,
         updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [overall, nextPrivate || null, nextPublic || null, ratingId],
    );

    await client.query(`DELETE FROM trip_rating_scores WHERE rating_id = $1`, [ratingId]);
    for (const s of normalized) {
      await client.query(
        `INSERT INTO trip_rating_scores (rating_id, criterion_id, score) VALUES ($1,$2,$3)`,
        [ratingId, s.criterionId, s.score],
      );
    }

    return result.rows[0];
  });

  await writeAudit({
    actorId: actor.id,
    action: 'rating.correct',
    entityType: 'trip_ratings',
    entityId: ratingId,
    metadata: { reason, previousOverall: row.overall_score, newOverall: overall },
    req,
  });

  cachePresets.rating('rating.correct');
  return getRatingDetail(ratingId, actor);
}

function canViewPrivateFeedback(actor) {
  return Boolean(
    actor &&
      (hasPermission(actor, 'upgrades.review') ||
        hasPermission(actor, 'trips.manage')),
  );
}

function sanitizeRatingRow(row, actor) {
  if (!row) return row;
  if (canViewPrivateFeedback(actor)) return row;
  const { private_feedback, ...safe } = row;
  return { ...safe, private_feedback: undefined };
}

async function getRatingDetail(ratingId, actor = null) {
  const res = await query(
    `SELECT tr.id, tr.trip_id, tr.member_id, tr.rated_by, tr.overall_score,
            tr.public_notes, tr.created_at, tr.updated_at,
            ${canViewPrivateFeedback(actor) ? 'tr.private_feedback,' : ''}
            mp.first_name AS member_first_name, mp.last_name AS member_last_name,
            rb.first_name AS rater_first_name, rb.last_name AS rater_last_name,
            t.title AS trip_title,
            COALESCE(
              (SELECT json_agg(json_build_object(
                 'criterionId', rs.criterion_id,
                 'code', rc.code,
                 'name', rc.name,
                 'score', rs.score
               ))
               FROM trip_rating_scores rs
               JOIN rating_criteria rc ON rc.id = rs.criterion_id
               WHERE rs.rating_id = tr.id),
              '[]'::json
            ) AS scores,
            COALESCE(
              (SELECT json_agg(json_build_object(
                 'id', h.id,
                 'reason', h.reason,
                 'previousOverall', h.previous_overall_score,
                 'newOverall', h.new_overall_score,
                 'changedBy', h.changed_by,
                 'createdAt', h.created_at
               ) ORDER BY h.created_at DESC)
               FROM trip_rating_history h
               WHERE h.rating_id = tr.id),
              '[]'::json
            ) AS history
     FROM trip_ratings tr
     JOIN member_profiles mp ON mp.id = tr.member_id
     JOIN member_profiles rb ON rb.id = tr.rated_by
     JOIN trips t ON t.id = tr.trip_id
     WHERE tr.id = $1`,
    [ratingId],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Rating not found');
  return sanitizeRatingRow(res.rows[0], actor);
}

async function listRatings({ tripId, memberId, page = 1, limit = 20 } = {}, actor = null) {
  const where = [];
  const params = [];
  if (tripId) {
    params.push(tripId);
    where.push(`tr.trip_id = $${params.length}`);
  }
  if (memberId) {
    params.push(memberId);
    where.push(`tr.member_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  params.push(limit, (page - 1) * limit);
  const includePrivate = canViewPrivateFeedback(actor);

  const res = await query(
    `SELECT tr.id, tr.trip_id, tr.member_id, tr.rated_by, tr.overall_score,
            tr.public_notes, tr.created_at, tr.updated_at,
            ${includePrivate ? 'tr.private_feedback,' : ''}
            mp.first_name AS member_first_name, mp.last_name AS member_last_name,
            rb.first_name AS rater_first_name, rb.last_name AS rater_last_name,
            t.title AS trip_title,
            COALESCE(
              (SELECT json_agg(json_build_object(
                 'criterionId', rs.criterion_id,
                 'code', rc.code,
                 'name', rc.name,
                 'score', rs.score
               ))
               FROM trip_rating_scores rs
               JOIN rating_criteria rc ON rc.id = rs.criterion_id
               WHERE rs.rating_id = tr.id),
              '[]'::json
            ) AS scores
     FROM trip_ratings tr
     JOIN member_profiles mp ON mp.id = tr.member_id
     JOIN member_profiles rb ON rb.id = tr.rated_by
     JOIN trips t ON t.id = tr.trip_id
     ${whereSql}
     ORDER BY tr.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return res.rows.map((row) => sanitizeRatingRow(row, actor));
}

module.exports = {
  listCriteria,
  upsertCriterion,
  createRating,
  correctRating,
  getRatingDetail,
  listUpgradeRequests,
  listMyUpgradeRecommendations,
  reviewUpgradeRequest,
  listRatings,
};

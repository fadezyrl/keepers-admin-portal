/**
 * Cross-module P4 integrations (idempotent).
 * Trip → Passport stamps, Academy → Passport/Rewards handled in academyAssessmentService.
 */

const { query } = require('../config/db');
const passportService = require('./passportService');
const rewardsService = require('./rewardsService');
const { createNotification } = require('./notificationService');

/**
 * When attendance is marked attended, issue eligible passport stamps + loyalty points.
 * Safe to call repeatedly (stamp uniqueness + ledger idempotency keys).
 */
async function onTripAttendanceConfirmed(userId, tripId) {
  if (!userId || !tripId) return { stamps: [], points: null };

  const stamps = [];

  const first = await passportService.tryIssueStamp(userId, 'first_adventure', {
    sourceType: 'trip_attendance',
    sourceId: `first:${userId}`,
    metadata: { tripId },
  });
  if (first) stamps.push(first);

  // Category/terrain stamps from denormalized label + assignments
  const tripMeta = await query(
    `SELECT COALESCE(
       (
         SELECT string_agg(lower(tc.code || ' ' || tc.name), ' ')
         FROM trip_category_assignments tca
         JOIN trip_categories tc ON tc.id = tca.category_id
         WHERE tca.trip_id = t.id
       ),
       lower(COALESCE(t.category, ''))
     ) AS category_blob
     FROM trips t
     WHERE t.id = $1`,
    [tripId],
  );
  const cat = String(tripMeta.rows[0]?.category_blob || '');
  if (cat.includes('desert')) {
    const desert = await passportService.tryIssueStamp(userId, 'desert_explorer', {
      sourceType: 'trip_attendance',
      sourceId: tripId,
      metadata: { tripId },
    });
    if (desert) stamps.push(desert);
  }
  if (cat.includes('mountain')) {
    const mountain = await passportService.tryIssueStamp(userId, 'mountain_explorer', {
      sourceType: 'trip_attendance',
      sourceId: tripId,
      metadata: { tripId },
    });
    if (mountain) stamps.push(mountain);
  }

  let points = null;
  try {
    points = await rewardsService.earnPoints(userId, {
      points: 10,
      sourceType: 'trip_attendance',
      sourceId: tripId,
      idempotencyKey: `trip_attendance:${userId}:${tripId}`,
      reason: 'Completed adventure attendance',
    });
  } catch {
    /* non-fatal */
  }

  if (stamps.length > 0) {
    try {
      await createNotification({
        userId,
        type: 'passport',
        title: 'Passport updated',
        body: 'A new Adventure Passport stamp was earned.',
        data: { tripId, stampCodes: stamps.map((s) => s.stamp_definition_id) },
      });
    } catch {
      /* non-fatal */
    }
  }

  return { stamps, points };
}

/**
 * Share a completed trip to the community feed (member-initiated via body).
 * Returns existing share if already published for this trip by this author.
 */
async function shareTripToFeed(actor, tripId, bodyText = '') {
  const existing = await query(
    `SELECT id FROM community_posts
     WHERE author_id = $1 AND trip_id = $2 AND post_type = 'trip_share'
       AND deleted_at IS NULL
     LIMIT 1`,
    [actor.id, tripId],
  );
  if (existing.rows[0]) {
    return { id: existing.rows[0].id, alreadyShared: true };
  }

  const trip = await query(
    `SELECT id, title FROM trips WHERE id = $1 AND deleted_at IS NULL`,
    [tripId],
  );
  if (!trip.rows[0]) {
    const { AppError } = require('../utils/AppError');
    throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  }

  const communityService = require('./communityService');
  const post = await communityService.createPost(
    actor,
    {
      body: bodyText || `Shared adventure: ${trip.rows[0].title}`,
      postType: 'trip_share',
      tripId,
      status: 'published',
    },
    null,
  );
  return { ...post, alreadyShared: false };
}

module.exports = {
  onTripAttendanceConfirmed,
  shareTripToFeed,
};

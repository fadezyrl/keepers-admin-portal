const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { writeAudit } = require('./auditService');
const { createNotification } = require('./notificationService');

function mapAuthor(row) {
  return {
    id: row.author_id || row.id,
    firstName: row.first_name || null,
    lastName: row.last_name || null,
    username: row.username || null,
    avatarUrl: row.avatar_url || null,
  };
}

function mapPost(row, extras = {}) {
  return {
    id: row.id,
    authorId: row.author_id,
    author: extras.author || mapAuthor(row),
    postType: row.post_type,
    body: row.body,
    category: row.category,
    tripId: row.trip_id,
    adventureRouteId: row.adventure_route_id,
    vehicleId: row.vehicle_id,
    status: row.status,
    likeCount: row.like_count || 0,
    commentCount: row.comment_count || 0,
    bookmarkCount: row.bookmark_count || 0,
    media: extras.media || [],
    likedByMe: !!extras.likedByMe,
    bookmarkedByMe: !!extras.bookmarkedByMe,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadMedia(postIds) {
  if (!postIds.length) return new Map();
  const res = await query(
    `SELECT * FROM community_post_media WHERE post_id = ANY($1::uuid[]) ORDER BY sort_order ASC`,
    [postIds],
  );
  const map = new Map();
  for (const m of res.rows) {
    if (!map.has(m.post_id)) map.set(m.post_id, []);
    map.get(m.post_id).push({
      id: m.id,
      mediaUrl: m.media_url,
      mediaType: m.media_type,
      thumbUrl: m.thumb_url,
      sortOrder: m.sort_order,
    });
  }
  return map;
}

async function listFeed(actor, { cursor, limit = 20 } = {}) {
  assertPermission(actor, 'community.read');
  const lim = Math.min(Number(limit) || 20, 50);
  const params = [];
  let cursorClause = '';
  if (cursor) {
    const [ts, id] = String(cursor).split('|');
    params.push(ts, id);
    cursorClause = `AND (p.published_at, p.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
  }
  params.push(lim);
  const res = await query(
    `SELECT p.*, mp.first_name, mp.last_name, mp.username, mp.avatar_url
     FROM community_posts p
     JOIN member_profiles mp ON mp.id = p.author_id
     WHERE p.deleted_at IS NULL AND p.status = 'published'
       ${cursorClause}
     ORDER BY p.published_at DESC, p.id DESC
     LIMIT $${params.length}`,
    params,
  );
  const ids = res.rows.map((r) => r.id);
  const mediaMap = await loadMedia(ids);
  let liked = new Set();
  let booked = new Set();
  if (ids.length) {
    const likes = await query(
      `SELECT post_id FROM community_reactions WHERE user_id = $1 AND post_id = ANY($2::uuid[]) AND reaction = 'like'`,
      [actor.id, ids],
    );
    liked = new Set(likes.rows.map((r) => r.post_id));
    const bms = await query(
      `SELECT post_id FROM community_bookmarks WHERE user_id = $1 AND post_id = ANY($2::uuid[])`,
      [actor.id, ids],
    );
    booked = new Set(bms.rows.map((r) => r.post_id));
  }
  const items = res.rows.map((r) =>
    mapPost(r, {
      media: mediaMap.get(r.id) || [],
      likedByMe: liked.has(r.id),
      bookmarkedByMe: booked.has(r.id),
    }),
  );
  const last = res.rows[res.rows.length - 1];
  return {
    items,
    nextCursor: last ? `${last.published_at.toISOString()}|${last.id}` : null,
  };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Member may only link a post to a trip they registered for or attended. */
async function assertActorLinkedToTrip(actorId, tripId, client = null) {
  if (!tripId) return null;
  if (!UUID_RE.test(String(tripId))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid trip id');
  }
  const runner = client ? (sql, params) => client.query(sql, params) : query;
  const res = await runner(
    `SELECT t.id
     FROM trips t
     LEFT JOIN trip_registrations reg
       ON reg.trip_id = t.id AND reg.user_id = $1
     LEFT JOIN trip_attendance att
       ON att.trip_id = t.id AND att.user_id = $1
     WHERE t.id = $2
       AND t.deleted_at IS NULL
       AND (reg.id IS NOT NULL OR att.id IS NOT NULL)
     LIMIT 1`,
    [actorId, tripId],
  );
  if (!res.rows[0]) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'You can only link posts to your own trips',
    );
  }
  return res.rows[0];
}

async function createPost(actor, body = {}, req) {
  assertPermission(actor, 'community.post');
  const text = String(body.body || '').trim();
  if (!text && !(Array.isArray(body.media) && body.media.length)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Post body or media required');
  }
  if (text.length > 8000) throw new AppError(400, 'VALIDATION_ERROR', 'Body too long');
  const postType = body.postType || 'story';
  const status = body.status === 'draft' ? 'draft' : 'published';
  const media = Array.isArray(body.media) ? body.media.slice(0, 12) : [];
  const tripId = body.tripId || null;
  const vehicleId = body.vehicleId || null;

  if (tripId) {
    await assertActorLinkedToTrip(actor.id, tripId);
  }
  if (vehicleId) {
    const vehicleService = require('./vehicleService');
    await vehicleService.assertOwnedVehicle(actor.id, vehicleId);
  }

  const post = await withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO community_posts (
         author_id, post_type, body, category, trip_id, adventure_route_id, vehicle_id,
         status, published_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [
        actor.id,
        postType,
        text,
        body.category || null,
        tripId,
        body.adventureRouteId || null,
        vehicleId,
        status,
        status === 'published' ? new Date() : null,
      ],
    );
    const row = res.rows[0];
    for (let i = 0; i < media.length; i += 1) {
      const m = media[i];
      await client.query(
        `INSERT INTO community_post_media (post_id, media_url, media_type, thumb_url, sort_order)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          row.id,
          String(m.mediaUrl || m.url),
          m.mediaType === 'video' ? 'video' : 'image',
          m.thumbUrl || null,
          i,
        ],
      );
    }
    return row;
  });

  await writeAudit({
    actorId: actor.id,
    action: 'community.post.create',
    entityType: 'community_post',
    entityId: post.id,
    metadata: { postType, status },
    req,
  });

  // Passport stamp + loyalty earn (idempotent helpers; ignore failures)
  try {
    const passportService = require('./passportService');
    await passportService.tryIssueStamp(actor.id, 'community_contributor', {
      sourceType: 'community_post',
      sourceId: post.id,
    });
  } catch {
    /* optional */
  }
  try {
    const rewardsService = require('./rewardsService');
    await rewardsService.earnPoints(actor.id, {
      points: 5,
      sourceType: 'community_post',
      sourceId: post.id,
      idempotencyKey: `community_post:${post.id}`,
      reason: 'Published community post',
    });
  } catch {
    /* optional */
  }

  const mediaMap = await loadMedia([post.id]);
  return mapPost(post, { media: mediaMap.get(post.id) || [] });
}

async function getPost(actor, id) {
  assertPermission(actor, 'community.read');
  const res = await query(
    `SELECT p.*, mp.first_name, mp.last_name, mp.username, mp.avatar_url
     FROM community_posts p
     JOIN member_profiles mp ON mp.id = p.author_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Post not found');
  const canModerate = hasPermission(actor, 'community.moderate');
  if (row.status !== 'published' && row.author_id !== actor.id && !canModerate) {
    throw new AppError(404, 'NOT_FOUND', 'Post not found');
  }
  const mediaMap = await loadMedia([id]);
  const like = await query(
    `SELECT 1 FROM community_reactions WHERE post_id = $1 AND user_id = $2 AND reaction = 'like'`,
    [id, actor.id],
  );
  const bm = await query(
    `SELECT 1 FROM community_bookmarks WHERE post_id = $1 AND user_id = $2`,
    [id, actor.id],
  );
  return mapPost(row, {
    media: mediaMap.get(id) || [],
    likedByMe: like.rows.length > 0,
    bookmarkedByMe: bm.rows.length > 0,
  });
}

async function updatePost(actor, id, body = {}, req) {
  assertPermission(actor, 'community.post');
  const existing = await query(
    `SELECT * FROM community_posts WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Post not found');
  if (row.author_id !== actor.id && !hasPermission(actor, 'community.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot edit this post');
  }
  const text = body.body != null ? String(body.body).trim() : row.body;
  if (text.length > 8000) throw new AppError(400, 'VALIDATION_ERROR', 'Body too long');
  const status = body.status || row.status;
  const res = await query(
    `UPDATE community_posts SET
       body = $2, category = COALESCE($3, category), status = $4,
       published_at = CASE
         WHEN $4 = 'published' AND published_at IS NULL THEN NOW()
         ELSE published_at
       END,
       updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id, text, body.category !== undefined ? body.category : null, status],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'community.post.update',
    entityType: 'community_post',
    entityId: id,
    req,
  });
  return getPost(actor, res.rows[0].id);
}

async function deletePost(actor, id, req) {
  assertPermission(actor, 'community.post');
  const existing = await query(
    `SELECT * FROM community_posts WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Post not found');
  if (row.author_id !== actor.id && !hasPermission(actor, 'community.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot delete this post');
  }
  await query(
    `UPDATE community_posts SET deleted_at = NOW(), status = 'removed', updated_at = NOW() WHERE id = $1`,
    [id],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'community.post.delete',
    entityType: 'community_post',
    entityId: id,
    req,
  });
  return { id, deleted: true };
}

async function toggleReaction(actor, postId, reaction = 'like') {
  assertPermission(actor, 'community.read');
  if (!['like', 'fire', 'support'].includes(reaction)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid reaction');
  }
  const post = await query(
    `SELECT id, author_id FROM community_posts WHERE id = $1 AND deleted_at IS NULL AND status = 'published'`,
    [postId],
  );
  if (!post.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Post not found');

  const existing = await query(
    `SELECT id FROM community_reactions WHERE post_id = $1 AND user_id = $2 AND reaction = $3`,
    [postId, actor.id, reaction],
  );

  if (existing.rows[0]) {
    await withTransaction(async (client) => {
      await client.query(`DELETE FROM community_reactions WHERE id = $1`, [existing.rows[0].id]);
      if (reaction === 'like') {
        await client.query(
          `UPDATE community_posts SET like_count = GREATEST(like_count - 1, 0) WHERE id = $1`,
          [postId],
        );
      }
    });
    return { postId, reaction, active: false };
  }

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO community_reactions (post_id, user_id, reaction) VALUES ($1,$2,$3)
       ON CONFLICT (post_id, user_id, reaction) DO NOTHING`,
      [postId, actor.id, reaction],
    );
    if (reaction === 'like') {
      await client.query(
        `UPDATE community_posts SET like_count = like_count + 1 WHERE id = $1`,
        [postId],
      );
    }
  });

  if (post.rows[0].author_id !== actor.id) {
    try {
      await createNotification({
        userId: post.rows[0].author_id,
        type: 'community',
        title: 'New reaction',
        body: 'Someone reacted to your community post.',
        data: { postId, screen: 'CommunityPostDetail' },
      });
    } catch {
      /* non-fatal */
    }
  }
  return { postId, reaction, active: true };
}

async function listComments(actor, postId, { limit = 40, offset = 0 } = {}) {
  assertPermission(actor, 'community.read');
  const lim = Math.min(Number(limit) || 40, 100);
  const off = Math.max(Number(offset) || 0, 0);
  const res = await query(
    `SELECT c.*, mp.first_name, mp.last_name, mp.username, mp.avatar_url
     FROM community_comments c
     JOIN member_profiles mp ON mp.id = c.author_id
     WHERE c.post_id = $1 AND c.deleted_at IS NULL AND c.status = 'visible'
     ORDER BY c.created_at ASC
     LIMIT $2 OFFSET $3`,
    [postId, lim, off],
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      parentId: r.parent_id,
      body: r.body,
      author: mapAuthor({ ...r, author_id: r.author_id }),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
    limit: lim,
    offset: off,
  };
}

async function addComment(actor, postId, body = {}) {
  assertPermission(actor, 'community.post');
  const text = String(body.body || '').trim();
  if (!text) throw new AppError(400, 'VALIDATION_ERROR', 'Comment body required');
  const post = await query(
    `SELECT id, author_id FROM community_posts WHERE id = $1 AND deleted_at IS NULL AND status = 'published'`,
    [postId],
  );
  if (!post.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Post not found');

  const row = await withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO community_comments (post_id, author_id, parent_id, body)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [postId, actor.id, body.parentId || null, text],
    );
    await client.query(
      `UPDATE community_posts SET comment_count = comment_count + 1 WHERE id = $1`,
      [postId],
    );
    return res.rows[0];
  });

  if (post.rows[0].author_id !== actor.id) {
    try {
      await createNotification({
        userId: post.rows[0].author_id,
        type: 'community',
        title: 'New comment',
        body: 'Someone commented on your community post.',
        data: { postId, commentId: row.id },
      });
    } catch {
      /* non-fatal */
    }
  }
  return {
    id: row.id,
    postId,
    parentId: row.parent_id,
    body: row.body,
    createdAt: row.created_at,
  };
}

async function deleteComment(actor, commentId) {
  assertPermission(actor, 'community.post');
  const existing = await query(
    `SELECT * FROM community_comments WHERE id = $1 AND deleted_at IS NULL`,
    [commentId],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Comment not found');
  if (row.author_id !== actor.id && !hasPermission(actor, 'community.moderate')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot delete this comment');
  }
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE community_comments SET deleted_at = NOW(), status = 'removed', updated_at = NOW() WHERE id = $1`,
      [commentId],
    );
    await client.query(
      `UPDATE community_posts SET comment_count = GREATEST(comment_count - 1, 0) WHERE id = $1`,
      [row.post_id],
    );
  });
  return { id: commentId, deleted: true };
}

async function toggleBookmark(actor, postId) {
  assertPermission(actor, 'community.read');
  const post = await query(
    `SELECT id FROM community_posts WHERE id = $1 AND deleted_at IS NULL AND status = 'published'`,
    [postId],
  );
  if (!post.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Post not found');
  const existing = await query(
    `SELECT id FROM community_bookmarks WHERE post_id = $1 AND user_id = $2`,
    [postId, actor.id],
  );
  if (existing.rows[0]) {
    await withTransaction(async (client) => {
      await client.query(`DELETE FROM community_bookmarks WHERE id = $1`, [existing.rows[0].id]);
      await client.query(
        `UPDATE community_posts SET bookmark_count = GREATEST(bookmark_count - 1, 0) WHERE id = $1`,
        [postId],
      );
    });
    return { postId, bookmarked: false };
  }
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO community_bookmarks (post_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [postId, actor.id],
    );
    await client.query(
      `UPDATE community_posts SET bookmark_count = bookmark_count + 1 WHERE id = $1`,
      [postId],
    );
  });
  return { postId, bookmarked: true };
}

async function follow(actor, targetUserId) {
  assertPermission(actor, 'community.read');
  if (targetUserId === actor.id) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Cannot follow yourself');
  }
  const target = await query(
    `SELECT id FROM member_profiles WHERE id = $1 AND deleted_at IS NULL AND status = 'approved'`,
    [targetUserId],
  );
  if (!target.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  await query(
    `INSERT INTO member_follows (follower_id, following_id) VALUES ($1,$2)
     ON CONFLICT (follower_id, following_id) DO NOTHING`,
    [actor.id, targetUserId],
  );
  try {
    await createNotification({
      userId: targetUserId,
      type: 'community',
      title: 'New follower',
      body: 'A Keepers member started following you.',
      data: { followerId: actor.id },
    });
  } catch {
    /* non-fatal */
  }
  return { followingId: targetUserId, following: true };
}

async function unfollow(actor, targetUserId) {
  assertPermission(actor, 'community.read');
  await query(
    `DELETE FROM member_follows WHERE follower_id = $1 AND following_id = $2`,
    [actor.id, targetUserId],
  );
  return { followingId: targetUserId, following: false };
}

async function listFollowers(actor, userId, { limit = 40, offset = 0 } = {}) {
  assertPermission(actor, 'community.read');
  const lim = Math.min(Number(limit) || 40, 100);
  const off = Math.max(Number(offset) || 0, 0);
  const res = await query(
    `SELECT mp.id, mp.first_name, mp.last_name, mp.username, mp.avatar_url, f.created_at
     FROM member_follows f
     JOIN member_profiles mp ON mp.id = f.follower_id
     WHERE f.following_id = $1
     ORDER BY f.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, lim, off],
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      username: r.username,
      avatarUrl: r.avatar_url,
      followedAt: r.created_at,
    })),
  };
}

async function listFollowing(actor, userId, { limit = 40, offset = 0 } = {}) {
  assertPermission(actor, 'community.read');
  const lim = Math.min(Number(limit) || 40, 100);
  const off = Math.max(Number(offset) || 0, 0);
  const res = await query(
    `SELECT mp.id, mp.first_name, mp.last_name, mp.username, mp.avatar_url, f.created_at
     FROM member_follows f
     JOIN member_profiles mp ON mp.id = f.following_id
     WHERE f.follower_id = $1
     ORDER BY f.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, lim, off],
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      username: r.username,
      avatarUrl: r.avatar_url,
      followedAt: r.created_at,
    })),
  };
}

async function createReport(actor, body = {}, req) {
  assertPermission(actor, 'community.read');
  const targetType = body.targetType;
  const reason = body.reason || 'other';
  if (!['post', 'comment', 'profile', 'media', 'listing'].includes(targetType)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid targetType');
  }
  if (!['spam', 'harassment', 'inappropriate', 'misinformation', 'other'].includes(reason)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid reason');
  }
  if (!body.targetId) throw new AppError(400, 'VALIDATION_ERROR', 'targetId required');
  const res = await query(
    `INSERT INTO content_reports (reporter_id, target_type, target_id, reason, details)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [
      actor.id,
      targetType,
      body.targetId,
      reason,
      body.details ? String(body.details).slice(0, 2000) : null,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'community.report.create',
    entityType: 'content_report',
    entityId: res.rows[0].id,
    metadata: { targetType, reason },
    req,
  });
  return {
    id: res.rows[0].id,
    status: res.rows[0].status,
    targetType,
    reason,
  };
}

async function listReports(actor, filters = {}) {
  assertPermission(actor, 'community.moderate');
  const params = [];
  const where = [];
  if (filters.status) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  const lim = Math.min(Number(filters.limit) || 50, 100);
  const off = Math.max(Number(filters.offset) || 0, 0);
  params.push(lim, off);
  const res = await query(
    `SELECT * FROM content_reports
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      reporterId: r.reporter_id,
      targetType: r.target_type,
      targetId: r.target_id,
      reason: r.reason,
      details: r.details,
      status: r.status,
      reviewedBy: r.reviewed_by,
      reviewedAt: r.reviewed_at,
      resolutionNotes: r.resolution_notes,
      createdAt: r.created_at,
    })),
  };
}

async function reviewReport(actor, id, body = {}, req) {
  assertPermission(actor, 'community.moderate');
  const status = body.status;
  if (!['under_review', 'action_taken', 'rejected', 'closed'].includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
  }
  const res = await query(
    `UPDATE content_reports SET
       status = $2,
       reviewed_by = $3,
       reviewed_at = NOW(),
       resolution_notes = $4,
       updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id, status, actor.id, body.resolutionNotes || null],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Report not found');

  if (status === 'action_taken' && body.hidePostId) {
    await query(
      `UPDATE community_posts SET status = 'hidden', updated_at = NOW()
       WHERE id = $1 AND deleted_at IS NULL`,
      [body.hidePostId],
    );
  }

  await writeAudit({
    actorId: actor.id,
    action: 'community.report.review',
    entityType: 'content_report',
    entityId: id,
    metadata: { status },
    req,
  });
  return { id, status };
}

module.exports = {
  listFeed,
  createPost,
  getPost,
  updatePost,
  deletePost,
  toggleReaction,
  listComments,
  addComment,
  deleteComment,
  toggleBookmark,
  follow,
  unfollow,
  listFollowers,
  listFollowing,
  createReport,
  listReports,
  reviewReport,
  mapPost,
  assertActorLinkedToTrip,
};

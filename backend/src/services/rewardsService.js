const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { writeAudit } = require('./auditService');
const { createNotification } = require('./notificationService');

async function getBalance(userId) {
  const res = await query(
    `SELECT balance_after FROM loyalty_ledger WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [userId],
  );
  return res.rows[0] ? Number(res.rows[0].balance_after) : 0;
}

async function earnPoints(userId, { points, sourceType, sourceId, idempotencyKey, reason, createdBy = null }) {
  const pts = Number(points);
  if (!Number.isFinite(pts) || pts <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'points must be positive');
  }
  if (!idempotencyKey) {
    throw new AppError(400, 'VALIDATION_ERROR', 'idempotencyKey required');
  }
  return withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT * FROM loyalty_ledger WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, idempotencyKey],
    );
    if (existing.rows[0]) return existing.rows[0];

    const balRes = await client.query(
      `SELECT balance_after FROM loyalty_ledger WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [userId],
    );
    // Advisory lock via latest row; if empty, start at 0
    const current = balRes.rows[0] ? Number(balRes.rows[0].balance_after) : 0;
    const next = current + pts;
    const inserted = await client.query(
      `INSERT INTO loyalty_ledger (
         user_id, entry_type, points, balance_after, source_type, source_id, idempotency_key, reason, created_by
       ) VALUES ($1,'earn',$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [userId, pts, next, sourceType, sourceId || null, idempotencyKey, reason || null, createdBy],
    );
    return inserted.rows[0];
  });
}

async function getMyLedger(actor, { limit = 40, offset = 0 } = {}) {
  assertPermission(actor, 'rewards.read');
  const lim = Math.min(Number(limit) || 40, 100);
  const off = Math.max(Number(offset) || 0, 0);
  const balance = await getBalance(actor.id);
  const res = await query(
    `SELECT * FROM loyalty_ledger WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [actor.id, lim, off],
  );
  return {
    balance,
    items: res.rows.map((r) => ({
      id: r.id,
      entryType: r.entry_type,
      points: r.points,
      balanceAfter: r.balance_after,
      sourceType: r.source_type,
      sourceId: r.source_id,
      reason: r.reason,
      createdAt: r.created_at,
    })),
  };
}

async function listRewards(actor, filters = {}) {
  assertPermission(actor, 'rewards.read');
  const canManage = hasPermission(actor, 'rewards.manage');
  const params = [];
  const where = [];
  if (!canManage) {
    where.push(`status = 'active'`);
    where.push(`(expires_at IS NULL OR expires_at > NOW())`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  const res = await query(
    `SELECT * FROM reward_definitions
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY points_cost ASC, title ASC`,
    params,
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      description: r.description,
      category: r.category,
      pointsCost: r.points_cost,
      inventory: r.inventory,
      status: r.status,
      terms: r.terms,
      expiresAt: r.expires_at,
    })),
  };
}

async function createReward(actor, body = {}, req) {
  assertPermission(actor, 'rewards.manage');
  const title = String(body.title || '').trim();
  const code = String(body.code || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  if (!title || !code) throw new AppError(400, 'VALIDATION_ERROR', 'title and code required');
  const res = await query(
    `INSERT INTO reward_definitions (
       code, title, description, category, points_cost, inventory, status, terms, expires_at, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      code,
      title,
      body.description || null,
      body.category || 'merchandise',
      Math.max(0, Number(body.pointsCost) || 0),
      body.inventory != null ? Number(body.inventory) : null,
      body.status === 'active' ? 'active' : 'draft',
      body.terms || null,
      body.expiresAt || null,
      actor.id,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'rewards.definition.create',
    entityType: 'reward_definition',
    entityId: res.rows[0].id,
    req,
  });
  return listRewards(actor).then((x) => x.items.find((i) => i.id === res.rows[0].id));
}

async function redeemReward(actor, rewardId, req) {
  assertPermission(actor, 'rewards.read');
  const result = await withTransaction(async (client) => {
    const rewardRes = await client.query(
      `SELECT * FROM reward_definitions WHERE id = $1 FOR UPDATE`,
      [rewardId],
    );
    const reward = rewardRes.rows[0];
    if (!reward || reward.status !== 'active') {
      throw new AppError(404, 'NOT_FOUND', 'Reward not available');
    }
    if (reward.expires_at && new Date(reward.expires_at) < new Date()) {
      throw new AppError(410, 'EXPIRED', 'Reward expired');
    }
    if (reward.inventory != null && reward.inventory <= 0) {
      throw new AppError(409, 'OUT_OF_STOCK', 'Reward inventory exhausted');
    }

    const balRes = await client.query(
      `SELECT balance_after FROM loyalty_ledger WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [actor.id],
    );
    const balance = balRes.rows[0] ? Number(balRes.rows[0].balance_after) : 0;
    const cost = Number(reward.points_cost);
    if (balance < cost) {
      throw new AppError(400, 'INSUFFICIENT_POINTS', 'Not enough points');
    }
    const next = balance - cost;
    const ledger = await client.query(
      `INSERT INTO loyalty_ledger (
         user_id, entry_type, points, balance_after, source_type, source_id, idempotency_key, reason, created_by
       ) VALUES ($1,'redeem',$2,$3,'reward_redemption',$4,$5,$6,$1)
       RETURNING *`,
      [
        actor.id,
        -cost,
        next,
        reward.id,
        `redeem:${actor.id}:${reward.id}:${Date.now()}`,
        `Redeemed ${reward.title}`,
      ],
    );
    if (reward.inventory != null) {
      await client.query(
        `UPDATE reward_definitions SET inventory = inventory - 1, updated_at = NOW() WHERE id = $1`,
        [reward.id],
      );
    }
    const redemption = await client.query(
      `INSERT INTO reward_redemptions (user_id, reward_id, points_spent, status, ledger_id)
       VALUES ($1,$2,$3,'requested',$4) RETURNING *`,
      [actor.id, reward.id, cost, ledger.rows[0].id],
    );
    return redemption.rows[0];
  });

  await writeAudit({
    actorId: actor.id,
    action: 'rewards.redeem',
    entityType: 'reward_redemption',
    entityId: result.id,
    req,
  });

  return {
    id: result.id,
    status: result.status,
    pointsSpent: result.points_spent,
    rewardId: result.reward_id,
  };
}

async function listRedemptions(actor, filters = {}) {
  const canManage = hasPermission(actor, 'rewards.manage');
  const params = [];
  const where = [];
  if (!canManage) {
    params.push(actor.id);
    where.push(`rr.user_id = $${params.length}`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`rr.status = $${params.length}`);
  }
  const res = await query(
    `SELECT rr.*, rd.title AS reward_title, rd.code AS reward_code
     FROM reward_redemptions rr
     JOIN reward_definitions rd ON rd.id = rr.reward_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY rr.created_at DESC
     LIMIT 100`,
    params,
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      rewardId: r.reward_id,
      rewardTitle: r.reward_title,
      rewardCode: r.reward_code,
      pointsSpent: r.points_spent,
      status: r.status,
      createdAt: r.created_at,
      fulfilledAt: r.fulfilled_at,
    })),
  };
}

async function updateRedemption(actor, id, body = {}, req) {
  assertPermission(actor, 'rewards.manage');
  const status = body.status;
  if (!['approved', 'fulfilled', 'rejected', 'cancelled'].includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
  }
  const res = await query(
    `UPDATE reward_redemptions SET
       status = $2,
       admin_notes = COALESCE($3, admin_notes),
       fulfilled_at = CASE WHEN $2 = 'fulfilled' THEN NOW() ELSE fulfilled_at END,
       updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id, status, body.adminNotes || null],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Redemption not found');
  await writeAudit({
    actorId: actor.id,
    action: 'rewards.redemption.update',
    entityType: 'reward_redemption',
    entityId: id,
    metadata: { status },
    req,
  });
  try {
    await createNotification({
      userId: res.rows[0].user_id,
      type: 'rewards',
      title: 'Reward update',
      body: `Your redemption is now ${status}.`,
      data: { redemptionId: id, status },
    });
  } catch {
    /* non-fatal */
  }
  return { id, status };
}

async function adminAdjustPoints(actor, body = {}, req) {
  assertPermission(actor, 'rewards.manage');
  const userId = body.userId;
  const points = Number(body.points);
  if (!userId || !Number.isFinite(points) || points === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'userId and non-zero points required');
  }
  if (!body.reason) throw new AppError(400, 'VALIDATION_ERROR', 'reason required');
  const row = await withTransaction(async (client) => {
    const balRes = await client.query(
      `SELECT balance_after FROM loyalty_ledger WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [userId],
    );
    const current = balRes.rows[0] ? Number(balRes.rows[0].balance_after) : 0;
    const next = current + points;
    if (next < 0) throw new AppError(400, 'VALIDATION_ERROR', 'Balance cannot go negative');
    const inserted = await client.query(
      `INSERT INTO loyalty_ledger (
         user_id, entry_type, points, balance_after, source_type, source_id, idempotency_key, reason, created_by
       ) VALUES ($1,'adjust',$2,$3,'admin_adjust',NULL,$4,$5,$6) RETURNING *`,
      [
        userId,
        points,
        next,
        `admin_adjust:${userId}:${Date.now()}:${Math.random()}`,
        body.reason,
        actor.id,
      ],
    );
    return inserted.rows[0];
  });
  await writeAudit({
    actorId: actor.id,
    action: 'rewards.adjust',
    entityType: 'loyalty_ledger',
    entityId: row.id,
    metadata: { userId, points, reason: body.reason },
    req,
  });
  return { balanceAfter: row.balance_after, points: row.points };
}

module.exports = {
  getBalance,
  earnPoints,
  getMyLedger,
  listRewards,
  createReward,
  redeemReward,
  listRedemptions,
  updateRedemption,
  adminAdjustPoints,
};

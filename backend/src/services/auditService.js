const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { hasPermission } = require('../middleware/auth');

async function writeAudit({
  actorId,
  action,
  entityType,
  entityId = null,
  metadata = {},
  req = null,
}) {
  await query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [
      actorId || null,
      action,
      entityType,
      entityId,
      JSON.stringify(metadata || {}),
      req?.ip || null,
      req?.headers?.['user-agent'] || null,
    ],
  );
}

async function listAuditLogs(actor, { limit = 50, offset = 0, action = null, entityType = null } = {}) {
  if (!hasPermission(actor, 'audit.read') && !hasPermission(actor, 'dashboard.read')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot read audit logs');
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const params = [];
  const where = [];

  if (action) {
    params.push(String(action));
    where.push(`al.action = $${params.length}`);
  }
  if (entityType) {
    params.push(String(entityType));
    where.push(`al.entity_type = $${params.length}`);
  }

  params.push(safeLimit);
  params.push(safeOffset);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const res = await query(
    `SELECT al.id, al.actor_id, al.action, al.entity_type, al.entity_id,
            al.metadata, al.ip_address, al.created_at,
            mp.first_name, mp.last_name, mp.email
     FROM audit_logs al
     LEFT JOIN member_profiles mp ON mp.id = al.actor_id
     ${whereSql}
     ORDER BY al.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      actorName: [row.first_name, row.last_name].filter(Boolean).join(' ') || null,
      actorEmail: row.email || null,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      metadata: row.metadata || {},
      ipAddress: row.ip_address,
      createdAt: row.created_at,
    })),
    limit: safeLimit,
    offset: safeOffset,
  };
}

module.exports = { writeAudit, listAuditLogs };

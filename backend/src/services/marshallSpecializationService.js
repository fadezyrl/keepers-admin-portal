const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { hasPermission } = require('../middleware/auth');

const MARSHALL_ROLE_CODES = new Set(['marshall', 'pre_marshall']);

function mapSpecialization(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    iconKey: row.icon_key,
    accentToken: row.accent_token,
    displayOrder: Number(row.display_order || 0),
    isActive: row.is_active !== false,
  };
}

async function listCatalog({ activeOnly = true } = {}) {
  const res = await query(
    `SELECT id, code, name, description, icon_key, accent_token, display_order, is_active
     FROM marshall_specializations
     ${activeOnly ? 'WHERE is_active = TRUE' : ''}
     ORDER BY display_order ASC, name ASC`,
  );
  return { items: res.rows.map(mapSpecialization) };
}

async function listForUser(userId) {
  const res = await query(
    `SELECT s.id, s.code, s.name, s.description, s.icon_key, s.accent_token,
            s.display_order, s.is_active, a.assigned_at
     FROM marshall_specialization_assignments a
     JOIN marshall_specializations s ON s.id = a.specialization_id
     WHERE a.user_id = $1 AND s.is_active = TRUE
     ORDER BY s.display_order ASC, s.name ASC`,
    [userId],
  );
  return res.rows.map((row) => ({
    ...mapSpecialization(row),
    assignedAt: row.assigned_at || null,
  }));
}

async function listForUsers(userIds) {
  if (!userIds || userIds.length === 0) return new Map();
  const res = await query(
    `SELECT a.user_id, s.id, s.code, s.name, s.description, s.icon_key,
            s.accent_token, s.display_order, s.is_active, a.assigned_at
     FROM marshall_specialization_assignments a
     JOIN marshall_specializations s ON s.id = a.specialization_id
     WHERE a.user_id = ANY($1::uuid[]) AND s.is_active = TRUE
     ORDER BY s.display_order ASC, s.name ASC`,
    [userIds],
  );
  const map = new Map();
  for (const row of res.rows) {
    const list = map.get(row.user_id) || [];
    list.push({
      ...mapSpecialization(row),
      assignedAt: row.assigned_at || null,
    });
    map.set(row.user_id, list);
  }
  return map;
}

async function assertMarshallCapable(client, userId) {
  const roles = await client.query(
    `SELECT r.code
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1`,
    [userId],
  );
  const codes = roles.rows.map((r) => r.code);
  const ok = codes.some((c) => MARSHALL_ROLE_CODES.has(c));
  if (!ok) {
    throw new AppError(
      400,
      'SPECIALIZATION_REQUIRES_MARSHALL',
      'Specializations can only be assigned to members with Marshall or Pre-Marshall club role',
    );
  }
  return codes;
}

async function resolveSpecializationIds(client, codes) {
  const unique = [...new Set((codes || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean))];
  if (unique.length === 0) return [];

  const res = await client.query(
    `SELECT id, code FROM marshall_specializations
     WHERE is_active = TRUE AND code = ANY($1::text[])`,
    [unique],
  );
  if (res.rows.length !== unique.length) {
    const found = new Set(res.rows.map((r) => r.code));
    const missing = unique.filter((c) => !found.has(c));
    throw new AppError(
      400,
      'INVALID_SPECIALIZATION',
      `Unknown or inactive specialization: ${missing.join(', ')}`,
    );
  }
  return res.rows.map((r) => r.id);
}

/**
 * Replace the full set of specializations for a Marshall.
 * Does not grant or remove club roles.
 */
async function setMemberSpecializations(memberId, specializationCodes, actor, req) {
  if (
    !hasPermission(actor, 'members.manage') &&
    !hasPermission(actor, 'roles.assign')
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot manage Marshall specializations');
  }

  const codes = Array.isArray(specializationCodes) ? specializationCodes : [];

  await withTransaction(async (client) => {
    const member = await client.query(
      `SELECT id FROM member_profiles WHERE id = $1 AND deleted_at IS NULL`,
      [memberId],
    );
    if (!member.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Member not found');
    }

    await assertMarshallCapable(client, memberId);
    const ids = await resolveSpecializationIds(client, codes);

    await client.query(
      `DELETE FROM marshall_specialization_assignments WHERE user_id = $1`,
      [memberId],
    );

    for (const specializationId of ids) {
      await client.query(
        `INSERT INTO marshall_specialization_assignments
           (user_id, specialization_id, assigned_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, specialization_id) DO NOTHING`,
        [memberId, specializationId, actor.id],
      );
    }
  });

  await writeAudit({
    actorId: actor.id,
    action: 'marshall.specializations.set',
    entityType: 'member_profiles',
    entityId: memberId,
    metadata: {
      specializationCodes: codes.map((c) => String(c).trim().toLowerCase()),
    },
    req,
  });

  return { items: await listForUser(memberId) };
}

module.exports = {
  MARSHALL_ROLE_CODES,
  mapSpecialization,
  listCatalog,
  listForUser,
  listForUsers,
  setMemberSpecializations,
};

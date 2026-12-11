const crypto = require('crypto');
const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { assertPermission, hasPermission } = require('../middleware/auth');

/**
 * Offline packs contain route/itinerary/safety JSON only.
 * They must NOT embed proprietary map tiles (provider ToS).
 */

function mapPack(row, { includePayload = false } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    tripId: row.trip_id,
    version: row.version,
    status: row.status,
    byteSize: row.byte_size,
    checksumSha256: row.checksum_sha256,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    containsMapTiles: false,
    offlineCapability: 'route_data',
  };
  if (includePayload) out.payload = row.payload || {};
  return out;
}

function buildChecksum(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload || {})).digest('hex');
}

function estimateByteSize(payload) {
  return Buffer.byteLength(JSON.stringify(payload || {}), 'utf8');
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new AppError(400, 'VALIDATION_ERROR', 'payload object required');
  }
  if (payload.mapTiles || payload.tiles) {
    throw new AppError(
      400,
      'TILES_NOT_ALLOWED',
      'Offline packs must not include map tiles (provider licensing)',
    );
  }
  return payload;
}

async function listPacks(actor, filters = {}) {
  assertPermission(actor, 'adventure.packs.read');
  const canManage = hasPermission(actor, 'adventure.packs.manage');
  const params = [];
  const where = ['deleted_at IS NULL'];
  if (!canManage) {
    where.push(`status = 'published'`);
    where.push(`(expires_at IS NULL OR expires_at > NOW())`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  const limit = Math.min(Number(filters.limit) || 40, 100);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  params.push(limit, offset);
  const res = await query(
    `SELECT * FROM offline_adventure_packs
     WHERE ${where.join(' AND ')}
     ORDER BY published_at DESC NULLS LAST, updated_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: res.rows.map((r) => mapPack(r)), limit, offset };
}

async function getPack(actor, id, { includePayload = false } = {}) {
  assertPermission(actor, 'adventure.packs.read');
  const canManage = hasPermission(actor, 'adventure.packs.manage');
  const res = await query(
    `SELECT * FROM offline_adventure_packs WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Pack not found');
  if (row.status !== 'published' && !canManage) {
    throw new AppError(404, 'NOT_FOUND', 'Pack not found');
  }
  if (
    row.status === 'published' &&
    row.expires_at &&
    new Date(row.expires_at) < new Date() &&
    !canManage
  ) {
    throw new AppError(410, 'PACK_EXPIRED', 'This adventure pack has expired');
  }
  return mapPack(row, { includePayload });
}

async function downloadPack(actor, id) {
  // Full payload for successful published packs only
  const pack = await getPack(actor, id, { includePayload: true });
  if (pack.status !== 'published' && !hasPermission(actor, 'adventure.packs.manage')) {
    throw new AppError(404, 'NOT_FOUND', 'Pack not found');
  }
  return {
    ...pack,
    downloadComplete: true,
    note: 'Route-data pack only. Map tiles are not included due to provider licensing.',
  };
}

async function createPack(actor, body = {}, req) {
  assertPermission(actor, 'adventure.packs.manage');
  const title = String(body.title || '').trim();
  const slug = String(body.slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-');
  if (!title || !slug) {
    throw new AppError(400, 'VALIDATION_ERROR', 'title and slug are required');
  }
  const payload = validatePayload(body.payload || {
    routes: [],
    meetingPoints: [],
    emergencyExits: [],
    itinerary: [],
    emergencyContacts: [],
    equipmentChecklist: [],
    safetyInstructions: [],
    fuelStations: [],
  });
  const byteSize = estimateByteSize(payload);
  const checksum = buildChecksum(payload);
  const status = body.status === 'published' ? 'published' : 'draft';
  const res = await query(
    `INSERT INTO offline_adventure_packs (
       slug, title, description, trip_id, version, status, payload,
       byte_size, checksum_sha256, published_at, expires_at, created_by, updated_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$12)
     RETURNING *`,
    [
      slug,
      title,
      body.description ? String(body.description).slice(0, 2000) : null,
      body.tripId || null,
      Math.max(1, Number(body.version) || 1),
      status,
      JSON.stringify(payload),
      byteSize,
      checksum,
      status === 'published' ? new Date() : null,
      body.expiresAt || null,
      actor.id,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.pack.create',
    entityType: 'offline_adventure_pack',
    entityId: res.rows[0].id,
    metadata: { slug, status, byteSize },
    req,
  });
  return mapPack(res.rows[0], { includePayload: true });
}

async function updatePack(actor, id, body = {}, req) {
  assertPermission(actor, 'adventure.packs.manage');
  const existing = await query(
    `SELECT * FROM offline_adventure_packs WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Pack not found');
  const fields = [];
  const params = [];
  const set = (col, val) => {
    params.push(val);
    fields.push(`${col} = $${params.length}`);
  };
  if (body.title !== undefined) set('title', String(body.title).slice(0, 200));
  if (body.description !== undefined) {
    set('description', body.description ? String(body.description).slice(0, 2000) : null);
  }
  if (body.payload !== undefined) {
    const payload = validatePayload(body.payload);
    set('payload', JSON.stringify(payload));
    set('byte_size', estimateByteSize(payload));
    set('checksum_sha256', buildChecksum(payload));
    // Bump version when payload changes
    set('version', (existing.rows[0].version || 1) + 1);
  }
  if (body.status !== undefined) {
    if (!['draft', 'published', 'retired'].includes(body.status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
    }
    set('status', body.status);
    if (body.status === 'published' && existing.rows[0].status !== 'published') {
      set('published_at', new Date());
    }
  }
  if (body.expiresAt !== undefined) set('expires_at', body.expiresAt || null);
  set('updated_by', actor.id);
  fields.push('updated_at = NOW()');
  params.push(id);
  const res = await query(
    `UPDATE offline_adventure_packs SET ${fields.join(', ')}
     WHERE id = $${params.length} RETURNING *`,
    params,
  );
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.pack.update',
    entityType: 'offline_adventure_pack',
    entityId: id,
    metadata: { fields: Object.keys(body) },
    req,
  });
  return mapPack(res.rows[0], { includePayload: true });
}

module.exports = {
  mapPack,
  listPacks,
  getPack,
  downloadPack,
  createPack,
  updatePack,
  validatePayload,
  buildChecksum,
};

const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { isValidLatLng } = require('../utils/gpsValidation');

const CATEGORIES = new Set([
  'desert', 'mountain', 'wadi', 'beach', 'camping', 'waterfall',
  'viewpoint', 'fuel', 'workshop', 'recovery', 'emergency',
  'border', 'partner', 'other',
]);
const DIFFICULTIES = new Set(['easy', 'moderate', 'challenging', 'expert']);
const STATUSES = new Set(['draft', 'published', 'archived']);

function mapRoute(row, { includeGeometry = true } = {}) {
  if (!row) return null;
  const base = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: row.category,
    difficulty: row.difficulty,
    terrain: row.terrain,
    distanceKm: row.distance_km != null ? Number(row.distance_km) : null,
    estimatedDurationMinutes: row.estimated_duration_minutes,
    elevationGainM: row.elevation_gain_m != null ? Number(row.elevation_gain_m) : null,
    region: row.region,
    countryCode: row.country_code,
    centerLatitude: row.center_latitude,
    centerLongitude: row.center_longitude,
    boundingBox: row.bounding_box,
    attributes: row.attributes || {},
    status: row.status,
    verificationStatus: row.verification_status,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includeGeometry) {
    base.geometry = row.geometry;
    base.waypoints = row.waypoints || [];
  }
  return base;
}

function normalizeRoutePayload(body = {}, { partial = false } = {}) {
  const data = {};
  if (!partial || body.title !== undefined) {
    const title = String(body.title || '').trim();
    if (!title || title.length > 200) {
      throw new AppError(400, 'VALIDATION_ERROR', 'title is required (max 200 chars)');
    }
    data.title = title;
  }
  if (body.slug !== undefined) {
    const slug = String(body.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    data.slug = slug || null;
  }
  if (body.description !== undefined) data.description = String(body.description || '').slice(0, 5000);
  if (body.category !== undefined) {
    if (!CATEGORIES.has(body.category)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid category');
    }
    data.category = body.category;
  }
  if (body.difficulty !== undefined) {
    if (!DIFFICULTIES.has(body.difficulty)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid difficulty');
    }
    data.difficulty = body.difficulty;
  }
  if (body.terrain !== undefined) data.terrain = body.terrain ? String(body.terrain).slice(0, 200) : null;
  if (body.distanceKm !== undefined) {
    const d = body.distanceKm == null ? null : Number(body.distanceKm);
    if (d != null && (!Number.isFinite(d) || d < 0 || d > 5000)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid distanceKm');
    }
    data.distanceKm = d;
  }
  if (body.estimatedDurationMinutes !== undefined) {
    const m = body.estimatedDurationMinutes == null ? null : Number(body.estimatedDurationMinutes);
    if (m != null && (!Number.isInteger(m) || m < 0 || m > 10080)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid estimatedDurationMinutes');
    }
    data.estimatedDurationMinutes = m;
  }
  if (body.elevationGainM !== undefined) {
    const e = body.elevationGainM == null ? null : Number(body.elevationGainM);
    data.elevationGainM = Number.isFinite(e) ? e : null;
  }
  if (body.region !== undefined) data.region = body.region ? String(body.region).slice(0, 120) : null;
  if (body.countryCode !== undefined) data.countryCode = String(body.countryCode || 'AE').slice(0, 8);
  if (body.centerLatitude !== undefined || body.centerLongitude !== undefined) {
    const lat = body.centerLatitude == null ? null : Number(body.centerLatitude);
    const lng = body.centerLongitude == null ? null : Number(body.centerLongitude);
    if (lat != null || lng != null) {
      if (!isValidLatLng(lat, lng)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid center coordinates');
      }
    }
    data.centerLatitude = lat;
    data.centerLongitude = lng;
  }
  if (body.geometry !== undefined) {
    if (!body.geometry || typeof body.geometry !== 'object') {
      throw new AppError(400, 'VALIDATION_ERROR', 'geometry must be a GeoJSON object');
    }
    data.geometry = body.geometry;
  }
  if (body.waypoints !== undefined) {
    if (!Array.isArray(body.waypoints)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'waypoints must be an array');
    }
    data.waypoints = body.waypoints.slice(0, 500);
  }
  if (body.attributes !== undefined) {
    data.attributes = body.attributes && typeof body.attributes === 'object' ? body.attributes : {};
  }
  if (body.status !== undefined) {
    if (!STATUSES.has(body.status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
    }
    data.status = body.status;
  }
  if (body.verificationStatus !== undefined) {
    const vs = body.verificationStatus;
    if (!['unverified', 'community', 'admin_reviewed', 'verified'].includes(vs)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid verificationStatus');
    }
    data.verificationStatus = vs;
  }
  return data;
}

async function listRoutes(actor, filters = {}) {
  assertPermission(actor, 'adventure.routes.read');
  const canManage = hasPermission(actor, 'adventure.routes.manage');
  const params = [];
  const where = ['deleted_at IS NULL'];
  if (!canManage || filters.publishedOnly !== false) {
    if (!canManage) {
      where.push(`status = 'published'`);
    } else if (filters.status) {
      params.push(filters.status);
      where.push(`status = $${params.length}`);
    }
  }
  if (filters.category) {
    params.push(filters.category);
    where.push(`category = $${params.length}`);
  }
  if (filters.difficulty) {
    params.push(filters.difficulty);
    where.push(`difficulty = $${params.length}`);
  }
  if (filters.q) {
    params.push(`%${String(filters.q).trim()}%`);
    where.push(`(title ILIKE $${params.length} OR region ILIKE $${params.length})`);
  }
  const limit = Math.min(Number(filters.limit) || 50, 100);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  params.push(limit, offset);
  const res = await query(
    `SELECT * FROM adventure_routes
     WHERE ${where.join(' AND ')}
     ORDER BY published_at DESC NULLS LAST, updated_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    items: res.rows.map((r) => mapRoute(r, { includeGeometry: false })),
    limit,
    offset,
  };
}

async function getRoute(actor, id, { includeApprovedScouting = true } = {}) {
  assertPermission(actor, 'adventure.routes.read');
  const canManage = hasPermission(actor, 'adventure.routes.manage');
  const res = await query(
    `SELECT * FROM adventure_routes WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Route not found');
  if (row.status !== 'published' && !canManage) {
    throw new AppError(404, 'NOT_FOUND', 'Route not found');
  }
  const route = mapRoute(row);
  if (includeApprovedScouting) {
    const scouts = await query(
      `SELECT id, title, observation_type, terrain_notes, obstacle_notes, condition_notes,
              latitude, longitude, observed_at, status, verification_label, media_urls
       FROM scouting_reports
       WHERE adventure_route_id = $1 AND deleted_at IS NULL AND status = 'approved'
       ORDER BY observed_at DESC
       LIMIT 50`,
      [id],
    );
    route.approvedScouting = scouts.rows.map((s) => ({
      id: s.id,
      title: s.title,
      observationType: s.observation_type,
      terrainNotes: s.terrain_notes,
      obstacleNotes: s.obstacle_notes,
      conditionNotes: s.condition_notes,
      latitude: s.latitude,
      longitude: s.longitude,
      observedAt: s.observed_at,
      status: s.status,
      verificationLabel: s.verification_label,
      mediaUrls: s.media_urls || [],
      isOfficialSafetyFact: s.verification_label === 'verified',
    }));
  }
  return route;
}

async function createRoute(actor, body, req) {
  assertPermission(actor, 'adventure.routes.manage');
  const data = normalizeRoutePayload(body, { partial: false });
  const status = data.status || 'draft';
  const res = await query(
    `INSERT INTO adventure_routes (
       slug, title, description, category, difficulty, terrain, distance_km,
       estimated_duration_minutes, elevation_gain_m, region, country_code,
       center_latitude, center_longitude, geometry, waypoints, attributes,
       status, verification_status, published_at, created_by, updated_by
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,
       $17,$18,$19,$20,$20
     ) RETURNING *`,
    [
      data.slug || null,
      data.title,
      data.description || null,
      data.category || 'desert',
      data.difficulty || 'moderate',
      data.terrain || null,
      data.distanceKm ?? null,
      data.estimatedDurationMinutes ?? null,
      data.elevationGainM ?? null,
      data.region || null,
      data.countryCode || 'AE',
      data.centerLatitude ?? null,
      data.centerLongitude ?? null,
      JSON.stringify(data.geometry || { type: 'LineString', coordinates: [] }),
      JSON.stringify(data.waypoints || []),
      JSON.stringify(data.attributes || {}),
      status,
      data.verificationStatus || 'unverified',
      status === 'published' ? new Date() : null,
      actor.id,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.route.create',
    entityType: 'adventure_route',
    entityId: res.rows[0].id,
    metadata: { title: data.title, status },
    req,
  });
  return mapRoute(res.rows[0]);
}

async function updateRoute(actor, id, body, req) {
  assertPermission(actor, 'adventure.routes.manage');
  const existing = await query(
    `SELECT * FROM adventure_routes WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Route not found');
  const data = normalizeRoutePayload(body, { partial: true });
  const fields = [];
  const params = [];
  const set = (col, val) => {
    params.push(val);
    fields.push(`${col} = $${params.length}`);
  };
  if (data.title !== undefined) set('title', data.title);
  if (data.slug !== undefined) set('slug', data.slug);
  if (data.description !== undefined) set('description', data.description);
  if (data.category !== undefined) set('category', data.category);
  if (data.difficulty !== undefined) set('difficulty', data.difficulty);
  if (data.terrain !== undefined) set('terrain', data.terrain);
  if (data.distanceKm !== undefined) set('distance_km', data.distanceKm);
  if (data.estimatedDurationMinutes !== undefined) {
    set('estimated_duration_minutes', data.estimatedDurationMinutes);
  }
  if (data.elevationGainM !== undefined) set('elevation_gain_m', data.elevationGainM);
  if (data.region !== undefined) set('region', data.region);
  if (data.countryCode !== undefined) set('country_code', data.countryCode);
  if (data.centerLatitude !== undefined) set('center_latitude', data.centerLatitude);
  if (data.centerLongitude !== undefined) set('center_longitude', data.centerLongitude);
  if (data.geometry !== undefined) set('geometry', JSON.stringify(data.geometry));
  if (data.waypoints !== undefined) set('waypoints', JSON.stringify(data.waypoints));
  if (data.attributes !== undefined) set('attributes', JSON.stringify(data.attributes));
  if (data.verificationStatus !== undefined) set('verification_status', data.verificationStatus);
  if (data.status !== undefined) {
    set('status', data.status);
    if (data.status === 'published' && existing.rows[0].status !== 'published') {
      set('published_at', new Date());
    }
  }
  set('updated_by', actor.id);
  fields.push('updated_at = NOW()');
  params.push(id);
  const res = await query(
    `UPDATE adventure_routes SET ${fields.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params,
  );
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.route.update',
    entityType: 'adventure_route',
    entityId: id,
    metadata: { fields: Object.keys(data) },
    req,
  });
  return mapRoute(res.rows[0]);
}

async function softDeleteRoute(actor, id, req) {
  assertPermission(actor, 'adventure.routes.manage');
  const res = await query(
    `UPDATE adventure_routes SET deleted_at = NOW(), updated_at = NOW(), updated_by = $2
     WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [id, actor.id],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Route not found');
  await writeAudit({
    actorId: actor.id,
    action: 'adventure.route.delete',
    entityType: 'adventure_route',
    entityId: id,
    req,
  });
  return { id };
}

module.exports = {
  CATEGORIES,
  DIFFICULTIES,
  mapRoute,
  normalizeRoutePayload,
  listRoutes,
  getRoute,
  createRoute,
  updateRoute,
  softDeleteRoute,
};

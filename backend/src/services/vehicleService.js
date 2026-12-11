const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');

const DRIVE_TYPES = new Set(['4wd', 'awd', 'rwd', 'fwd', 'other', '']);

function mapVehicle(row, { includeVin = true } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    manufacturer: row.manufacturer,
    model: row.model,
    year: row.model_year || row.year || null,
    image: row.image_url || row.image || null,
    isPrimary: Boolean(row.is_primary),
    color: row.color || null,
    notes: row.notes || null,
    driveType: row.drive_type || null,
    tireSize: row.tire_size || null,
    recoveryGear: row.recovery_gear || null,
    modifications: row.modifications || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
  if (includeVin) {
    out.vin = row.vin || null;
  }
  return out;
}

function normalizePayload(payload = {}) {
  const manufacturer = String(payload.manufacturer || '').trim();
  const model = String(payload.model || '').trim();
  if (!manufacturer || manufacturer.length > 80) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Manufacturer is required (max 80 chars)');
  }
  if (!model || model.length > 80) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Model is required (max 80 chars)');
  }

  const yearRaw = payload.year ?? payload.modelYear ?? payload.model_year ?? null;
  const year =
    yearRaw === null || yearRaw === undefined || yearRaw === ''
      ? null
      : String(yearRaw).trim().slice(0, 10);

  const vin =
    payload.vin === null || payload.vin === undefined || payload.vin === ''
      ? null
      : String(payload.vin).trim().slice(0, 32);

  const driveTypeRaw = String(payload.driveType || payload.drive_type || '')
    .trim()
    .toLowerCase();
  if (driveTypeRaw && !DRIVE_TYPES.has(driveTypeRaw)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid drive type');
  }

  const textField = (value, max) => {
    if (value === null || value === undefined || value === '') return null;
    const s = String(value).trim();
    if (s.length > max) {
      throw new AppError(400, 'VALIDATION_ERROR', `Field exceeds ${max} characters`);
    }
    return s;
  };

  return {
    manufacturer,
    model,
    year,
    vin,
    image: textField(payload.image ?? payload.imageUrl ?? payload.image_url, 2000),
    isPrimary: payload.isPrimary === true || payload.is_primary === true,
    color: textField(payload.color, 40),
    notes: textField(payload.notes, 1000),
    driveType: driveTypeRaw || null,
    tireSize: textField(payload.tireSize ?? payload.tire_size, 40),
    recoveryGear: textField(payload.recoveryGear ?? payload.recovery_gear, 1000),
    modifications: textField(payload.modifications, 1000),
  };
}

async function listMyVehicles(userId) {
  const res = await query(
    `SELECT id, manufacturer, model, model_year, vin, image_url, is_primary,
            color, notes, drive_type, tire_size, recovery_gear, modifications,
            created_at, updated_at
     FROM vehicles
     WHERE user_id = $1 AND deleted_at IS NULL
     ORDER BY is_primary DESC, updated_at DESC`,
    [userId],
  );
  return res.rows.map((row) => mapVehicle(row, { includeVin: true }));
}

async function getOwnedVehicle(userId, vehicleId, client = null) {
  const q = client ? client.query.bind(client) : query;
  const res = await q(
    `SELECT * FROM vehicles
     WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [vehicleId, userId],
  );
  return res.rows[0] || null;
}

async function clearPrimaryFlags(userId, client, exceptId = null) {
  if (exceptId) {
    await client.query(
      `UPDATE vehicles SET is_primary = FALSE, updated_at = NOW()
       WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2 AND is_primary = TRUE`,
      [userId, exceptId],
    );
  } else {
    await client.query(
      `UPDATE vehicles SET is_primary = FALSE, updated_at = NOW()
       WHERE user_id = $1 AND deleted_at IS NULL AND is_primary = TRUE`,
      [userId],
    );
  }
}

async function createVehicle(userId, payload, req) {
  const data = normalizePayload(payload);

  const vehicle = await withTransaction(async (client) => {
    const countRes = await client.query(
      `SELECT COUNT(*)::int AS n FROM vehicles WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    const count = countRes.rows[0].n;
    if (count >= 20) {
      throw new AppError(400, 'VEHICLE_LIMIT', 'Maximum of 20 vehicles allowed');
    }

    const makePrimary = data.isPrimary || count === 0;
    if (makePrimary) {
      await clearPrimaryFlags(userId, client);
    }

    const inserted = await client.query(
      `INSERT INTO vehicles (
         user_id, manufacturer, model, model_year, vin, image_url, is_primary,
         color, notes, drive_type, tire_size, recovery_gear, modifications
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        userId,
        data.manufacturer,
        data.model,
        data.year,
        data.vin,
        data.image,
        makePrimary,
        data.color,
        data.notes,
        data.driveType,
        data.tireSize,
        data.recoveryGear,
        data.modifications,
      ],
    );
    return inserted.rows[0];
  });

  await writeAudit({
    actorId: userId,
    action: 'vehicle.create',
    entityType: 'vehicles',
    entityId: vehicle.id,
    req,
  });
  return mapVehicle(vehicle);
}

async function updateVehicle(userId, vehicleId, payload, req) {
  const existing = await getOwnedVehicle(userId, vehicleId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Vehicle not found');
  }

  const data = normalizePayload({
    manufacturer: payload.manufacturer ?? existing.manufacturer,
    model: payload.model ?? existing.model,
    year: payload.year ?? payload.modelYear ?? existing.model_year,
    vin: payload.vin !== undefined ? payload.vin : existing.vin,
    image:
      payload.image !== undefined || payload.imageUrl !== undefined
        ? payload.image ?? payload.imageUrl
        : existing.image_url,
    isPrimary:
      payload.isPrimary !== undefined || payload.is_primary !== undefined
        ? payload.isPrimary ?? payload.is_primary
        : existing.is_primary,
    color: payload.color !== undefined ? payload.color : existing.color,
    notes: payload.notes !== undefined ? payload.notes : existing.notes,
    driveType:
      payload.driveType !== undefined || payload.drive_type !== undefined
        ? payload.driveType ?? payload.drive_type
        : existing.drive_type,
    tireSize:
      payload.tireSize !== undefined || payload.tire_size !== undefined
        ? payload.tireSize ?? payload.tire_size
        : existing.tire_size,
    recoveryGear:
      payload.recoveryGear !== undefined || payload.recovery_gear !== undefined
        ? payload.recoveryGear ?? payload.recovery_gear
        : existing.recovery_gear,
    modifications:
      payload.modifications !== undefined
        ? payload.modifications
        : existing.modifications,
  });

  const vehicle = await withTransaction(async (client) => {
    if (data.isPrimary) {
      await clearPrimaryFlags(userId, client, vehicleId);
    } else if (existing.is_primary && data.isPrimary === false) {
      // Keep at least one primary when demoting
      const others = await client.query(
        `SELECT id FROM vehicles
         WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2
         ORDER BY updated_at DESC LIMIT 1`,
        [userId, vehicleId],
      );
      if (others.rows[0]) {
        await client.query(
          `UPDATE vehicles SET is_primary = TRUE, updated_at = NOW() WHERE id = $1`,
          [others.rows[0].id],
        );
      } else {
        data.isPrimary = true;
      }
    }

    const updated = await client.query(
      `UPDATE vehicles SET
         manufacturer = $1,
         model = $2,
         model_year = $3,
         vin = $4,
         image_url = COALESCE($5, image_url),
         is_primary = $6,
         color = $7,
         notes = $8,
         drive_type = $9,
         tire_size = $10,
         recovery_gear = $11,
         modifications = $12,
         updated_at = NOW()
       WHERE id = $13 AND user_id = $14 AND deleted_at IS NULL
       RETURNING *`,
      [
        data.manufacturer,
        data.model,
        data.year,
        data.vin,
        data.image,
        data.isPrimary,
        data.color,
        data.notes,
        data.driveType,
        data.tireSize,
        data.recoveryGear,
        data.modifications,
        vehicleId,
        userId,
      ],
    );
    if (!updated.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Vehicle not found');
    }
    return updated.rows[0];
  });

  await writeAudit({
    actorId: userId,
    action: 'vehicle.update',
    entityType: 'vehicles',
    entityId: vehicleId,
    req,
  });
  return mapVehicle(vehicle);
}

async function deleteVehicle(userId, vehicleId, req) {
  const existing = await getOwnedVehicle(userId, vehicleId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Vehicle not found');
  }

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE vehicles SET deleted_at = NOW(), is_primary = FALSE, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [vehicleId, userId],
    );

    if (existing.is_primary) {
      const next = await client.query(
        `SELECT id FROM vehicles
         WHERE user_id = $1 AND deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT 1`,
        [userId],
      );
      if (next.rows[0]) {
        await client.query(
          `UPDATE vehicles SET is_primary = TRUE, updated_at = NOW() WHERE id = $1`,
          [next.rows[0].id],
        );
      }
    }
  });

  await writeAudit({
    actorId: userId,
    action: 'vehicle.delete',
    entityType: 'vehicles',
    entityId: vehicleId,
    req,
  });
  return { id: vehicleId, deleted: true };
}

async function assertOwnedVehicle(userId, vehicleId, client = null) {
  if (!vehicleId) return null;
  const row = await getOwnedVehicle(userId, vehicleId, client);
  if (!row) {
    throw new AppError(400, 'INVALID_VEHICLE', 'Vehicle not found in your garage');
  }
  return row;
}

module.exports = {
  mapVehicle,
  normalizePayload,
  listMyVehicles,
  createVehicle,
  updateVehicle,
  deleteVehicle,
  getOwnedVehicle,
  assertOwnedVehicle,
};

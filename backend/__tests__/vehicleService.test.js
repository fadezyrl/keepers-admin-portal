/**
 * Garage vehicle validation / mapping (no DB).
 * Run: node --test __tests__/vehicleService.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dbPath = path.resolve(__dirname, '../src/config/db.js');
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async () => ({ rows: [] }),
    withTransaction: async (fn) => fn({ query: async () => ({ rows: [] }) }),
  },
};

const auditPath = path.resolve(__dirname, '../src/services/auditService.js');
require.cache[auditPath] = {
  id: auditPath,
  filename: auditPath,
  loaded: true,
  exports: { writeAudit: async () => undefined, listAuditLogs: async () => ({ items: [] }) },
};

const {
  normalizePayload,
  mapVehicle,
} = require('../src/services/vehicleService');

describe('vehicleService.normalizePayload', () => {
  it('requires manufacturer and model', () => {
    assert.throws(
      () => normalizePayload({ manufacturer: '', model: 'X' }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => normalizePayload({ manufacturer: 'Jeep', model: '' }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });

  it('accepts valid payload and normalizes drive type', () => {
    const data = normalizePayload({
      manufacturer: 'Jeep',
      model: 'Wrangler',
      year: 2022,
      driveType: '4WD',
      isPrimary: true,
    });
    assert.equal(data.manufacturer, 'Jeep');
    assert.equal(data.model, 'Wrangler');
    assert.equal(data.year, '2022');
    assert.equal(data.driveType, '4wd');
    assert.equal(data.isPrimary, true);
  });

  it('rejects invalid drive type', () => {
    assert.throws(
      () =>
        normalizePayload({
          manufacturer: 'Jeep',
          model: 'Wrangler',
          driveType: 'hover',
        }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });
});

describe('vehicleService.mapVehicle', () => {
  it('maps DB row to API shape', () => {
    const mapped = mapVehicle({
      id: 'v1',
      manufacturer: 'Toyota',
      model: 'Land Cruiser',
      model_year: '2019',
      vin: 'SECRET',
      image_url: 'https://example.com/a.jpg',
      is_primary: true,
      drive_type: '4wd',
    });
    assert.equal(mapped.id, 'v1');
    assert.equal(mapped.year, '2019');
    assert.equal(mapped.isPrimary, true);
    assert.equal(mapped.vin, 'SECRET');
    assert.equal(mapped.driveType, '4wd');
  });

  it('can omit VIN', () => {
    const mapped = mapVehicle(
      {
        id: 'v1',
        manufacturer: 'Toyota',
        model: 'LC',
        vin: 'SECRET',
        is_primary: false,
      },
      { includeVin: false },
    );
    assert.equal(mapped.vin, undefined);
  });
});

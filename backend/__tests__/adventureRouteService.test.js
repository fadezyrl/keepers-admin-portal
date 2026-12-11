/**
 * P3 adventure route payload validation (mocked DB).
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
  exports: { writeAudit: async () => undefined },
};

const {
  normalizeRoutePayload,
  mapRoute,
} = require('../src/services/adventureRouteService');

describe('adventureRouteService.normalizeRoutePayload', () => {
  it('requires title', () => {
    assert.throws(
      () => normalizeRoutePayload({ title: '' }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });

  it('rejects invalid category', () => {
    assert.throws(
      () => normalizeRoutePayload({ title: 'Liwa', category: 'space' }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });

  it('accepts desert route with coords', () => {
    const data = normalizeRoutePayload({
      title: 'Al Badayer loop',
      category: 'desert',
      difficulty: 'moderate',
      centerLatitude: 24.98,
      centerLongitude: 55.65,
    });
    assert.equal(data.title, 'Al Badayer loop');
    assert.equal(data.category, 'desert');
    assert.equal(data.centerLatitude, 24.98);
  });

  it('rejects null-island center', () => {
    assert.throws(
      () =>
        normalizeRoutePayload({
          title: 'Bad',
          centerLatitude: 0,
          centerLongitude: 0,
        }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });
});

describe('adventureRouteService.mapRoute', () => {
  it('maps verification without claiming safety', () => {
    const mapped = mapRoute({
      id: 'r1',
      title: 'Wadi',
      category: 'wadi',
      difficulty: 'easy',
      status: 'published',
      verification_status: 'unverified',
      geometry: { type: 'LineString', coordinates: [] },
      waypoints: [],
      attributes: {},
    });
    assert.equal(mapped.verificationStatus, 'unverified');
  });
});

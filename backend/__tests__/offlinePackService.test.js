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
  validatePayload,
  buildChecksum,
  mapPack,
} = require('../src/services/offlinePackService');

describe('offlinePackService.validatePayload', () => {
  it('rejects map tiles', () => {
    assert.throws(
      () => validatePayload({ mapTiles: [{ z: 1 }] }),
      (err) => err.code === 'TILES_NOT_ALLOWED',
    );
  });

  it('accepts route-data payload', () => {
    const payload = validatePayload({
      routes: [],
      meetingPoints: [{ name: 'Gate' }],
      safetyInstructions: ['Carry recovery gear'],
    });
    assert.equal(payload.meetingPoints.length, 1);
  });
});

describe('offlinePackService.mapPack', () => {
  it('declares no map tiles', () => {
    const mapped = mapPack({
      id: 'p1',
      slug: 'liwa-day',
      title: 'Liwa day pack',
      version: 1,
      status: 'published',
      payload: {},
    });
    assert.equal(mapped.containsMapTiles, false);
    assert.equal(mapped.offlineCapability, 'route_data');
  });

  it('checksum is stable', () => {
    assert.equal(buildChecksum({ a: 1 }), buildChecksum({ a: 1 }));
  });
});

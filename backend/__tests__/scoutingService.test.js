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

const notifPath = path.resolve(__dirname, '../src/services/notificationService.js');
require.cache[notifPath] = {
  id: notifPath,
  filename: notifPath,
  loaded: true,
  exports: { createNotification: async () => ({}), notifyMany: async () => [] },
};

const { mapReport, OBS_TYPES } = require('../src/services/scoutingService');

describe('scoutingService.mapReport', () => {
  it('marks only verified as official safety fact', () => {
    const unverified = mapReport({
      id: '1',
      title: 'Soft sand',
      observation_type: 'terrain',
      media_urls: [],
      status: 'pending',
      verification_label: 'unverified',
    });
    assert.equal(unverified.isOfficialSafetyFact, false);

    const verified = mapReport({
      id: '2',
      title: 'Verified exit',
      observation_type: 'waypoint',
      media_urls: [],
      status: 'approved',
      verification_label: 'verified',
    });
    assert.equal(verified.isOfficialSafetyFact, true);
  });

  it('includes known observation types', () => {
    assert.ok(OBS_TYPES.has('obstacle'));
    assert.ok(OBS_TYPES.has('hazard'));
  });
});

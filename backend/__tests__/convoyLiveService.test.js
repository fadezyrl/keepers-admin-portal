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

const { mapParticipant, mapSession } = require('../src/services/convoyLiveService');

describe('convoyLiveService.mapParticipant privacy', () => {
  it('does not expose coords when sharing disabled', () => {
    const p = mapParticipant(
      {
        user_id: 'u1',
        location_sharing_enabled: false,
        last_latitude: 24.4,
        last_longitude: 54.3,
        last_location_at: new Date().toISOString(),
        connection_status: 'connected',
      },
      { staleAfterSeconds: 120, includeLocation: true },
    );
    assert.equal(p.locationSharingEnabled, false);
    assert.equal(p.isLive, false);
    assert.equal(p.latitude, undefined);
  });

  it('marks stale when last update is old', () => {
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const p = mapParticipant(
      {
        user_id: 'u1',
        location_sharing_enabled: true,
        last_latitude: 24.4,
        last_longitude: 54.3,
        last_location_at: old,
        connection_status: 'connected',
      },
      { staleAfterSeconds: 120, includeLocation: true },
    );
    assert.equal(p.isStale, true);
    assert.equal(p.isLive, false);
    assert.equal(p.connectionStatus, 'stale');
    assert.equal(p.latitude, 24.4);
  });

  it('marks live when fresh and sharing', () => {
    const p = mapParticipant(
      {
        user_id: 'u1',
        location_sharing_enabled: true,
        last_latitude: 24.4,
        last_longitude: 54.3,
        last_location_at: new Date().toISOString(),
        connection_status: 'connected',
      },
      { staleAfterSeconds: 120, includeLocation: true },
    );
    assert.equal(p.isLive, true);
    assert.equal(p.isStale, false);
  });
});

describe('convoyLiveService.mapSession', () => {
  it('maps session fields', () => {
    const s = mapSession({
      id: 's1',
      trip_id: 't1',
      status: 'active',
      started_by: 'u1',
      started_at: new Date().toISOString(),
      stale_after_seconds: 90,
    });
    assert.equal(s.staleAfterSeconds, 90);
    assert.equal(s.status, 'active');
  });
});

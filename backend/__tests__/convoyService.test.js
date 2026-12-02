/**
 * Convoy management unit tests (pure helpers + authorization rules).
 * Run: node --test __tests__/convoyService.test.js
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
  exports: { writeAudit: async () => {} },
};

const notifyPath = path.resolve(
  __dirname,
  '../src/services/notificationService.js',
);
require.cache[notifyPath] = {
  id: notifyPath,
  filename: notifyPath,
  loaded: true,
  exports: { createNotification: async () => {} },
};

const cachePath = path.resolve(
  __dirname,
  '../src/services/cacheInvalidationService.js',
);
require.cache[cachePath] = {
  id: cachePath,
  filename: cachePath,
  loaded: true,
  exports: { presets: { trip: () => {} } },
};

const authPath = path.resolve(__dirname, '../src/middleware/auth.js');
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    hasPermission: (actor, code) =>
      Boolean(actor?.permissions?.includes(code)),
  },
};

const {
  assertSequentialDriverPositions,
  normalizeConvoyPutPayload,
  canManageTripConvoy,
  buildConvoyPayload,
  convoyVersionFromRows,
} = require('../src/services/convoyService');

describe('assertSequentialDriverPositions', () => {
  it('accepts empty and sequential 1..n', () => {
    assert.equal(assertSequentialDriverPositions([]), true);
    assert.equal(assertSequentialDriverPositions([1, 2, 3]), true);
    assert.equal(assertSequentialDriverPositions([3, 1, 2]), true);
  });

  it('rejects gaps and duplicates', () => {
    assert.equal(assertSequentialDriverPositions([1, 3]), false);
    assert.equal(assertSequentialDriverPositions([1, 1]), false);
    assert.equal(assertSequentialDriverPositions([0, 1]), false);
  });
});

describe('normalizeConvoyPutPayload', () => {
  it('normalizes support null and ordered drivers', () => {
    const result = normalizeConvoyPutPayload({
      supportUserId: null,
      driverUserIds: ['a', 'b'],
      expectedVersion: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(result.supportUserId, null);
    assert.deepEqual(result.driverUserIds, ['a', 'b']);
    assert.equal(result.expectedVersion, '2026-01-01T00:00:00.000Z');
  });

  it('rejects duplicate drivers', () => {
    assert.throws(
      () =>
        normalizeConvoyPutPayload({
          driverUserIds: ['a', 'a'],
        }),
      (err) => err.code === 'DUPLICATE_MEMBER' && err.status === 400,
    );
  });

  it('rejects support also listed as driver', () => {
    assert.throws(
      () =>
        normalizeConvoyPutPayload({
          supportUserId: 's1',
          driverUserIds: ['s1', 'd2'],
        }),
      (err) => err.code === 'DUPLICATE_MEMBER',
    );
  });

  it('rejects non-array driverUserIds', () => {
    assert.throws(
      () => normalizeConvoyPutPayload({ driverUserIds: 'nope' }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });
});

describe('canManageTripConvoy', () => {
  const trip = { organizer_id: 'org-1' };

  it('allows trips.manage', () => {
    assert.equal(
      canManageTripConvoy(trip, {
        id: 'admin',
        permissions: ['trips.manage'],
      }),
      true,
    );
  });

  it('allows organizer with trips.manage_own', () => {
    assert.equal(
      canManageTripConvoy(trip, {
        id: 'org-1',
        permissions: ['trips.manage_own'],
      }),
      true,
    );
  });

  it('denies non-organizer without trips.manage', () => {
    assert.equal(
      canManageTripConvoy(trip, {
        id: 'member',
        permissions: ['trips.manage_own', 'trips.create'],
      }),
      false,
    );
  });

  it('denies unauthenticated', () => {
    assert.equal(canManageTripConvoy(trip, null), false);
  });
});

describe('buildConvoyPayload', () => {
  it('maps leader, support, drivers and myPosition', () => {
    const trip = {
      id: 't1',
      title: 'Desert Dawn',
      status: 'published',
      organizer_id: 'u-leader',
      trip_date: '2026-04-01',
    };
    const rows = [
      {
        user_id: 'u-leader',
        trip_role: 'leader',
        position: 0,
        first_name: 'Alex',
        last_name: 'Lead',
        updated_at: '2026-03-01T10:00:00.000Z',
      },
      {
        user_id: 'u-support',
        trip_role: 'support',
        position: 0,
        first_name: 'Sam',
        last_name: 'Support',
        updated_at: '2026-03-01T11:00:00.000Z',
      },
      {
        user_id: 'u-d1',
        trip_role: 'driver',
        position: 1,
        first_name: 'Dana',
        last_name: 'One',
        updated_at: '2026-03-01T12:00:00.000Z',
      },
    ];

    const payload = buildConvoyPayload(trip, rows, 'u-d1');
    assert.equal(payload.leader.member.id, 'u-leader');
    assert.equal(payload.support.member.id, 'u-support');
    assert.equal(payload.drivers.length, 1);
    assert.equal(payload.drivers[0].position, 1);
    assert.equal(payload.myPosition.label, 'Driver 1');
    assert.equal(payload.totalMembers, 3);
    assert.equal(payload.version, '2026-03-01T12:00:00.000Z');
  });

  it('handles historical trip with only organizer leader', () => {
    const trip = {
      id: 't2',
      title: 'Legacy',
      status: 'completed',
      organizer_id: 'u-leader',
      trip_date: '2025-01-01',
    };
    const rows = [
      {
        user_id: 'u-leader',
        trip_role: 'leader',
        position: 0,
        first_name: 'Alex',
        last_name: 'Lead',
        updated_at: '2025-01-01T00:00:00.000Z',
      },
    ];
    const payload = buildConvoyPayload(trip, rows, 'u-leader');
    assert.equal(payload.support, null);
    assert.deepEqual(payload.drivers, []);
    assert.equal(payload.myPosition.role, 'leader');
  });
});

describe('convoyVersionFromRows', () => {
  it('returns null for empty', () => {
    assert.equal(convoyVersionFromRows([]), null);
  });

  it('picks latest updated_at', () => {
    const version = convoyVersionFromRows([
      { updated_at: '2026-01-01T00:00:00.000Z' },
      { updated_at: '2026-02-01T00:00:00.000Z' },
    ]);
    assert.equal(version, '2026-02-01T00:00:00.000Z');
  });
});

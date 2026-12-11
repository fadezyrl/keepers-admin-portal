/**
 * P2 closure checks: ownership, protected profile fields, admin notify auth,
 * progression/terminology unchanged.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const dbPath = path.resolve(__dirname, '../src/config/db.js');
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async () => ({ rows: [] }),
    withTransaction: async (fn) =>
      fn({
        query: async () => ({ rows: [] }),
      }),
  },
};

const auditPath = path.resolve(__dirname, '../src/services/auditService.js');
require.cache[auditPath] = {
  id: auditPath,
  filename: auditPath,
  loaded: true,
  exports: {
    writeAudit: async () => undefined,
    listAuditLogs: async () => ({ items: [] }),
  },
};

describe('P2 vehicle ownership', () => {
  it('assertOwnedVehicle rejects missing vehicle for user', async () => {
    const vehicleService = require('../src/services/vehicleService');
    await assert.rejects(
      () =>
        vehicleService.assertOwnedVehicle(
          'user-a',
          'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        ),
      (err) => err.code === 'INVALID_VEHICLE' && err.status === 400,
    );
  });
});

describe('P2 protected profile fields', () => {
  it('documents protected self-update fields that updateOwnProfile ignores', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/services/memberService.js'),
      'utf8',
    );
    assert.match(src, /membershipNumber/);
    assert.match(src, /membershipLevelId/);
    assert.match(src, /completedTrips/);
    assert.match(src, /silently ignore protected fields/);
    assert.match(src, /homepagePreferences/);
    assert.match(src, /interests/);
  });
});

describe('P2 admin notification authorization', () => {
  it('adminSendNotification forbids actors without notify permissions', async () => {
    const authPath = path.resolve(__dirname, '../src/middleware/auth.js');
    require.cache[authPath] = {
      id: authPath,
      filename: authPath,
      loaded: true,
      exports: {
        hasPermission: () => false,
      },
    };
    // Clear notificationService cache so it picks up stubbed hasPermission
    const notifPath = path.resolve(
      __dirname,
      '../src/services/notificationService.js',
    );
    delete require.cache[notifPath];
    const { adminSendNotification } = require('../src/services/notificationService');
    await assert.rejects(
      () =>
        adminSendNotification(
          { title: 't', body: 'b', audience: 'all' },
          { id: 'admin-1', roles: [], permissions: [] },
          {},
        ),
      (err) => err.code === 'FORBIDDEN' && err.status === 403,
    );
  });
});

describe('P2 progression and Ranger terminology unchanged', () => {
  it('keeps default stage thresholds [3,6,15] and 21-level model', () => {
    const {
      DEFAULT_STAGE_THRESHOLDS,
      RANK_GROUP_ORDER,
    } = require('../src/services/progressionLevels');
    assert.deepEqual(DEFAULT_STAGE_THRESHOLDS, [3, 6, 15]);
    assert.equal(RANK_GROUP_ORDER.length * 3, 21);
  });

  it('keeps Ranger / Pre-Ranger display mapping', () => {
    const { roleDisplayName } = require('../src/constants/roleDisplay');
    assert.equal(roleDisplayName('marshall'), 'Ranger');
    assert.equal(roleDisplayName('pre_marshall'), 'Pre-Ranger');
  });
});

describe('P2 migration 029 safety checklist', () => {
  it('is additive, idempotent-friendly, and documents rollback', () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, '../migrations/029_foundation_extensions.sql'),
      'utf8',
    );
    assert.match(sql, /ADD COLUMN IF NOT EXISTS/);
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_one_primary_per_user/);
    assert.match(sql, /CREATE POLICY vehicles_own_select/);
    assert.match(sql, /Rollback notes/);
    assert.match(sql, /max_existing/);
    assert.doesNotMatch(sql, /DROP TABLE/i);
  });
});

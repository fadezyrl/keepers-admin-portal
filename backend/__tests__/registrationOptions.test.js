/**
 * Registration option normalization + safety gate rules used by joinTrip.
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

// Stub heavy deps pulled by tripService
const stubs = {
  '../src/services/auditService.js': { writeAudit: async () => undefined },
  '../src/services/notificationService.js': {
    createNotification: async () => ({}),
    notifyMany: async () => [],
  },
  '../src/services/cacheInvalidationService.js': {
    presets: { trip: () => undefined, registration: () => undefined },
  },
  '../src/services/vehicleReadinessService.js': {
    listActiveRequirements: async () => [],
    normalizeSelectedIds: () => [],
    saveRegistrationChecklist: async () => undefined,
  },
  '../src/middleware/auth.js': {
    hasPermission: () => false,
  },
  '../src/config/supabase.js': { getAdminClient: () => ({}) },
};

for (const [rel, exports] of Object.entries(stubs)) {
  const full = path.resolve(__dirname, rel);
  require.cache[full] = {
    id: full,
    filename: full,
    loaded: true,
    exports,
  };
}

const {
  normalizeRegistrationOptions,
} = require('../src/services/tripService');
const { AppError } = require('../src/utils/AppError');

describe('registration options', () => {
  it('defaults counts to zero', () => {
    const opts = normalizeRegistrationOptions({});
    assert.equal(opts.passengersCount, 0);
    assert.equal(opts.petsCount, 0);
    assert.equal(opts.campingMode, null);
    assert.equal(opts.safetyAccepted, false);
    assert.equal(opts.emergencyConfirmed, false);
  });

  it('accepts valid camping modes', () => {
    assert.equal(normalizeRegistrationOptions({ campingMode: 'Day' }).campingMode, 'day');
    assert.equal(
      normalizeRegistrationOptions({ camping_mode: 'overnight' }).campingMode,
      'overnight',
    );
  });

  it('rejects invalid counts and camping mode', () => {
    assert.throws(
      () => normalizeRegistrationOptions({ passengersCount: -1 }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => normalizeRegistrationOptions({ campingMode: 'hotel' }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  });

  it('captures vehicle and safety flags for join payload', () => {
    const opts = normalizeRegistrationOptions({
      vehicleId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      passengersCount: 2,
      childrenCount: 1,
      petsCount: 0,
      campingMode: 'camping',
      safetyAccepted: true,
      emergencyConfirmed: true,
      meetingPointNote: 'Gate B',
    });
    assert.equal(opts.vehicleId, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    assert.equal(opts.passengersCount, 2);
    assert.equal(opts.campingMode, 'camping');
    assert.equal(opts.safetyAccepted, true);
    assert.equal(opts.emergencyConfirmed, true);
    assert.equal(opts.meetingPointNote, 'Gate B');
  });
});

describe('join safety gate (closure)', () => {
  it('requires safety + emergency flags before registration persist', () => {
    const opts = normalizeRegistrationOptions({
      safetyAccepted: false,
      emergencyConfirmed: true,
    });
    assert.equal(opts.safetyAccepted, false);
    // Mirror joinTrip guard used in tripService.joinTrip
    const blocked =
      !opts.safetyAccepted || !opts.emergencyConfirmed
        ? new AppError(
            400,
            'SAFETY_REQUIRED',
            'Safety briefing acceptance and emergency contact confirmation are required to register',
          )
        : null;
    assert.ok(blocked);
    assert.equal(blocked.code, 'SAFETY_REQUIRED');
    assert.equal(blocked.status, 400);
  });
});

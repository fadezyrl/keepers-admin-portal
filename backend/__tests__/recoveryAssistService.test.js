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
    withTransaction: async (fn) =>
      fn({
        query: async (sql, params) => {
          if (String(sql).includes('INSERT INTO recovery_requests')) {
            return {
              rows: [
                {
                  id: 'req1',
                  requester_id: 'u1',
                  problem_type: 'stuck',
                  status: 'requested',
                  passenger_count: 1,
                  communication_available: true,
                  media_urls: [],
                  is_emergency_disclaimer_accepted: true,
                },
              ],
            };
          }
          return { rows: [] };
        },
      }),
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

const authPath = path.resolve(__dirname, '../src/middleware/auth.js');
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    assertPermission: () => undefined,
    hasPermission: () => true,
  },
};

const {
  mapRequest,
  createRequest,
  PROBLEM_TYPES,
  STATUSES,
} = require('../src/services/recoveryAssistService');

describe('recoveryAssistService', () => {
  it('maps disclaimer on every request', () => {
    const mapped = mapRequest({
      id: 'r1',
      requester_id: 'u1',
      problem_type: 'breakdown',
      passenger_count: 0,
      communication_available: true,
      media_urls: [],
      status: 'requested',
      is_emergency_disclaimer_accepted: true,
    });
    assert.match(mapped.disclaimer, /not an emergency service/i);
  });

  it('requires emergency disclaimer on create', async () => {
    await assert.rejects(
      () =>
        createRequest(
          { id: 'u1', permissions: ['adventure.recovery.request'] },
          { problemType: 'stuck', isEmergencyDisclaimerAccepted: false },
        ),
      (err) => err.code === 'DISCLAIMER_REQUIRED',
    );
  });

  it('creates when disclaimer accepted', async () => {
    const created = await createRequest(
      { id: 'u1', permissions: ['adventure.recovery.request'] },
      {
        problemType: 'stuck',
        isEmergencyDisclaimerAccepted: true,
        description: 'High-centered on dune crest',
      },
    );
    assert.equal(created.id, 'req1');
    assert.equal(created.status, 'requested');
  });

  it('defines expected statuses', () => {
    for (const s of [
      'requested',
      'acknowledged',
      'assigned',
      'in_progress',
      'resolved',
      'cancelled',
    ]) {
      assert.ok(STATUSES.has(s));
    }
    assert.ok(PROBLEM_TYPES.has('winch'));
  });
});

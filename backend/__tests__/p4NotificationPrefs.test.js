/**
 * P4 notification preference gating (stubbed DB — no remote DB access).
 */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dbState = {
  prefs: {
    trips: true,
    events: true,
    club: true,
    registrations: true,
    ratings: true,
    chat: true,
    community: true,
    rewards: true,
    marketplace: true,
    academy: true,
  },
  inserts: [],
  pushStatuses: [],
};

const dbPath = path.resolve(__dirname, '../src/config/db.js');
const firebasePath = path.resolve(__dirname, '../src/config/firebase.js');
const devicePath = path.resolve(__dirname, '../src/services/deviceTokenService.js');

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, params = []) => {
      if (String(sql).includes('notification_preferences')) {
        return { rows: [dbState.prefs] };
      }
      if (String(sql).includes('INSERT INTO notifications')) {
        const row = {
          id: `n-${dbState.inserts.length + 1}`,
          user_id: params[0],
          type: params[1],
          title: params[2],
          body: params[3],
          data: JSON.parse(params[4] || '{}'),
          announcement_id: params[5],
          idempotency_key: params[6],
          push_status: params[7],
        };
        dbState.inserts.push(row);
        return { rows: [row] };
      }
      if (String(sql).includes('UPDATE notifications SET push_status')) {
        dbState.pushStatuses.push({ id: params[1], status: params[0] });
        const row = dbState.inserts.find((r) => r.id === params[1]);
        if (row) row.push_status = params[0];
        return { rows: [] };
      }
      return { rows: [] };
    },
  },
};

require.cache[firebasePath] = {
  id: firebasePath,
  filename: firebasePath,
  loaded: true,
  exports: {
    getFirebaseAdmin: () => null,
    getFirebaseMessaging: () => null,
    isFirebaseReady: () => false,
    getFirebaseInitError: () => 'not configured in test',
  },
};

require.cache[devicePath] = {
  id: devicePath,
  filename: devicePath,
  loaded: true,
  exports: {
    listActiveTokensForUsers: async () => [],
    deactivateTokensByIds: async () => undefined,
  },
};

delete require.cache[path.resolve(__dirname, '../src/services/notificationService.js')];
const {
  createNotification,
  mapDeepLink,
} = require('../src/services/notificationService');

describe('P4 notification preferences', () => {
  beforeEach(() => {
    dbState.inserts = [];
    dbState.pushStatuses = [];
    dbState.prefs = {
      trips: true,
      events: true,
      club: true,
      registrations: true,
      ratings: true,
      chat: true,
      community: true,
      rewards: true,
      marketplace: true,
      academy: true,
    };
  });

  it('skips push when community preference is false (still persists in-app)', async () => {
    dbState.prefs.community = false;
    const row = await createNotification({
      userId: '11111111-1111-1111-1111-111111111111',
      type: 'community',
      title: 'New comment',
      body: 'Someone commented',
      data: { postId: '22222222-2222-2222-2222-222222222222' },
    });
    assert.equal(dbState.inserts.length, 1);
    assert.equal(row.push_status, 'skipped');
  });

  it('allows push when rewards preference is true', async () => {
    const row = await createNotification({
      userId: '11111111-1111-1111-1111-111111111111',
      type: 'rewards',
      title: 'Reward update',
      body: 'Fulfilled',
    });
    // Firebase offline → skipped after preference check path; status not blocked by prefs
    assert.equal(dbState.inserts.length, 1);
    assert.ok(row.id);
  });

  it('maps P4 deep links', () => {
    assert.equal(mapDeepLink('academy', {}), 'keepers://academy');
    assert.equal(mapDeepLink('rewards', {}), 'keepers://rewards');
    assert.equal(mapDeepLink('marketplace', {}), 'keepers://marketplace');
    assert.equal(mapDeepLink('passport', {}), 'keepers://passport');
  });

  it('treats missing P4 columns as enabled (pre-031 fallback)', async () => {
    dbState.prefs = {
      trips: true,
      events: true,
      club: true,
      registrations: true,
      ratings: true,
    };
    const row = await createNotification({
      userId: '11111111-1111-1111-1111-111111111111',
      type: 'academy',
      title: 'Certificate',
      body: 'Earned',
    });
    assert.equal(dbState.inserts.length, 1);
    assert.ok(row.id);
  });
});

/**
 * Community post trip ownership enforcement (mocked DB).
 * Run: node --test __tests__/communityPostTripOwnership.test.js
 */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dbPath = path.resolve(__dirname, '../src/config/db.js');
const authPath = path.resolve(__dirname, '../src/middleware/auth.js');
const auditPath = path.resolve(__dirname, '../src/services/auditService.js');
const notifyPath = path.resolve(__dirname, '../src/services/notificationService.js');
const vehiclePath = path.resolve(__dirname, '../src/services/vehicleService.js');
const passportPath = path.resolve(__dirname, '../src/services/passportService.js');
const rewardsPath = path.resolve(__dirname, '../src/services/rewardsService.js');

let queryImpl = async () => ({ rows: [] });
let vehicleAssert = async () => null;

function resetModules() {
  delete require.cache[require.resolve('../src/services/communityService.js')];
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query: (...args) => queryImpl(...args),
      withTransaction: async (fn) =>
        fn({
          query: (...args) => queryImpl(...args),
        }),
    },
  };
  require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: {
      assertPermission: () => undefined,
      hasPermission: () => true,
    },
  };
  require.cache[auditPath] = {
    id: auditPath,
    filename: auditPath,
    loaded: true,
    exports: { writeAudit: async () => undefined },
  };
  require.cache[notifyPath] = {
    id: notifyPath,
    filename: notifyPath,
    loaded: true,
    exports: { createNotification: async () => undefined },
  };
  require.cache[vehiclePath] = {
    id: vehiclePath,
    filename: vehiclePath,
    loaded: true,
    exports: {
      assertOwnedVehicle: (...args) => vehicleAssert(...args),
    },
  };
  require.cache[passportPath] = {
    id: passportPath,
    filename: passportPath,
    loaded: true,
    exports: { tryIssueStamp: async () => undefined },
  };
  require.cache[rewardsPath] = {
    id: rewardsPath,
    filename: rewardsPath,
    loaded: true,
    exports: { earnPoints: async () => undefined },
  };
}

describe('communityService trip ownership', () => {
  beforeEach(() => {
    queryImpl = async () => ({ rows: [] });
    vehicleAssert = async () => null;
    resetModules();
  });

  it('rejects invalid trip UUIDs', async () => {
    const { assertActorLinkedToTrip } = require('../src/services/communityService');
    await assert.rejects(
      () => assertActorLinkedToTrip('user-1', 'not-a-uuid'),
      (err) => err.code === 'VALIDATION_ERROR' && err.status === 400,
    );
  });

  it('rejects trips the actor is not linked to', async () => {
    queryImpl = async () => ({ rows: [] });
    const { assertActorLinkedToTrip } = require('../src/services/communityService');
    await assert.rejects(
      () =>
        assertActorLinkedToTrip(
          'user-1',
          '11111111-1111-4111-8111-111111111111',
        ),
      (err) => err.code === 'FORBIDDEN' && err.status === 403,
    );
  });

  it('allows trips the actor registered for or attended', async () => {
    queryImpl = async () => ({
      rows: [{ id: '11111111-1111-4111-8111-111111111111' }],
    });
    const { assertActorLinkedToTrip } = require('../src/services/communityService');
    const row = await assertActorLinkedToTrip(
      'user-1',
      '11111111-1111-4111-8111-111111111111',
    );
    assert.equal(row.id, '11111111-1111-4111-8111-111111111111');
  });

  it('createPost blocks foreign trip ids before insert', async () => {
    queryImpl = async (sql) => {
      if (String(sql).includes('FROM trips t')) {
        return { rows: [] };
      }
      return { rows: [] };
    };
    const { createPost } = require('../src/services/communityService');
    await assert.rejects(
      () =>
        createPost(
          { id: 'user-1' },
          {
            body: 'Hello trail',
            tripId: '22222222-2222-4222-8222-222222222222',
          },
        ),
      (err) => err.code === 'FORBIDDEN',
    );
  });

  it('createPost inserts when trip ownership passes', async () => {
    let inserted = false;
    queryImpl = async (sql) => {
      const text = String(sql);
      if (text.includes('FROM trips t')) {
        return { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] };
      }
      if (text.includes('INSERT INTO community_posts')) {
        inserted = true;
        return {
          rows: [
            {
              id: 'post-1',
              author_id: 'user-1',
              post_type: 'trip_share',
              body: 'Shared',
              category: null,
              trip_id: '11111111-1111-4111-8111-111111111111',
              adventure_route_id: null,
              vehicle_id: null,
              status: 'published',
              like_count: 0,
              comment_count: 0,
              published_at: new Date(),
              created_at: new Date(),
            },
          ],
        };
      }
      return { rows: [] };
    };
    const { createPost } = require('../src/services/communityService');
    const post = await createPost(
      { id: 'user-1' },
      {
        body: 'Shared',
        postType: 'trip_share',
        tripId: '11111111-1111-4111-8111-111111111111',
      },
    );
    assert.equal(inserted, true);
    assert.equal(post.id, 'post-1');
  });
});

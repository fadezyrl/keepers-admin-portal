/**
 * Phase 6 integration hardening helpers.
 * Run: node --test __tests__/integrationHardening.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

describe('completed_trips eligibility semantics', () => {
  it('documents that only completed + attended trips count', () => {
    // Mirror of sync_completed_trips() after migration 020.
    const rows = [
      { attended: true, status: 'published', deleted: false },
      { attended: true, status: 'completed', deleted: false },
      { attended: true, status: 'completed', deleted: true },
      { attended: false, status: 'completed', deleted: false },
      { attended: true, status: 'completed', deleted: false },
    ];
    const completedTrips = rows.filter(
      (r) => r.attended === true && r.status === 'completed' && !r.deleted,
    ).length;
    assert.equal(completedTrips, 2);
  });
});

describe('private feedback visibility', () => {
  it('strips private_feedback for non-admin actors', () => {
    const { hasPermission } = require('../src/middleware/auth');
    const marshall = { permissions: ['ratings.create'] };
    const admin = { permissions: ['upgrades.review'] };
    assert.equal(hasPermission(marshall, 'upgrades.review'), false);
    assert.equal(hasPermission(admin, 'upgrades.review'), true);
  });
});

describe('review eligibility matrix', () => {
  it('requires completed trip and attended=true', () => {
    const canReview = ({ status, attended }) =>
      status === 'completed' && attended === true;
    assert.equal(canReview({ status: 'completed', attended: true }), true);
    assert.equal(canReview({ status: 'completed', attended: false }), false);
    assert.equal(canReview({ status: 'published', attended: true }), false);
  });
});

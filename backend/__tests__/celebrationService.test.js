/**
 * Celebration mapping helpers (pure).
 * Run: node --test __tests__/celebrationService.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { mapCelebration } = require('../src/services/celebrationService');

describe('mapCelebration', () => {
  it('builds driving upgrade copy with badge', () => {
    const mapped = mapCelebration({
      id: 'c1',
      promotion_type: 'driving_upgrade',
      previous_label: 'Junior 1',
      new_label: 'Junior 2',
      previous_code: 'junior_1',
      new_code: 'junior_2',
      source_id: 'u1',
      status: 'pending',
      created_at: '2026-01-01T00:00:00.000Z',
      achievement_code: 'level_junior_2',
      achievement_title: 'Junior 2',
      achievement_description: 'Promoted',
      achievement_icon_key: 'badge_level',
      achievement_type: 'driving_level',
      awarded_at: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(mapped.promotionType, 'driving_upgrade');
    assert.match(mapped.headline, /Congratulations/);
    assert.match(mapped.message, /Junior 2/);
    assert.equal(mapped.achievement.title, 'Junior 2');
  });

  it('builds club role copy', () => {
    const mapped = mapCelebration({
      id: 'c2',
      promotion_type: 'role_promotion',
      previous_label: 'Member',
      new_label: 'Pre-Marshall',
      previous_code: 'member',
      new_code: 'pre_marshall',
      source_id: 'r1',
      status: 'pending',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    assert.match(mapped.message, /club role/);
    assert.equal(mapped.achievement, null);
  });
});

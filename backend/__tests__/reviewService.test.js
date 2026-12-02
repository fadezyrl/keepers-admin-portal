/**
 * Trip & Marshall review helpers.
 * Run: node --test __tests__/reviewService.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { clampScore, round1, SCORE_KEYS } = require('../src/services/reviewService');
const { AppError } = require('../src/utils/AppError');

describe('review score validation', () => {
  it('accepts integer scores 1–5', () => {
    assert.equal(clampScore(1, 'test'), 1);
    assert.equal(clampScore(5, 'test'), 5);
    assert.equal(clampScore('3', 'test'), 3);
  });

  it('rejects out-of-range and non-integer scores', () => {
    assert.throws(() => clampScore(0, 'Overall'), (err) => err instanceof AppError);
    assert.throws(() => clampScore(6, 'Overall'), (err) => err instanceof AppError);
    assert.throws(() => clampScore(3.5, 'Overall'), (err) => err instanceof AppError);
  });

  it('exposes five Marshall review dimensions', () => {
    assert.deepEqual(SCORE_KEYS, [
      'leadership',
      'communication',
      'safetyManagement',
      'drivingGuidance',
      'overallPerformance',
    ]);
  });

  it('rounds aggregates to one decimal', () => {
    assert.equal(round1(4.26), 4.3);
    assert.equal(round1(null), null);
  });
});

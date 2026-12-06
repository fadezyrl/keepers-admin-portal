/**
 * Unit tests for drive category helpers.
 * Run: node --test __tests__/tripCategories.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  TRIP_CATEGORIES,
  TRIP_CATEGORY_CATALOG,
  isValidTripCategory,
  inferCategoryFromLegacy,
  assertTripCategory,
  assertTripCategories,
  normalizeTripCategoryName,
} = require('../src/constants/tripCategories');

describe('tripCategories', () => {
  it('exposes exactly six official categories', () => {
    assert.deepEqual(TRIP_CATEGORIES, [
      'Desert Drives',
      'Mountain Drives',
      'Campings',
      'Off-Road Classes',
      'Cross-Countries Trips',
      'Events',
    ]);
    assert.equal(TRIP_CATEGORY_CATALOG.length, 6);
  });

  it('validates known categories and remaps legacy labels', () => {
    assert.equal(isValidTripCategory('Desert Drives'), true);
    assert.equal(isValidTripCategory('Campings'), true);
    assert.equal(isValidTripCategory('Camping Drives'), true);
    assert.equal(isValidTripCategory('Trips & Events'), true);
    assert.equal(isValidTripCategory('Night Drive'), false);
    assert.equal(normalizeTripCategoryName('Camping Drives'), 'Campings');
    assert.equal(normalizeTripCategoryName('Trips & Events'), 'Events');
  });

  it('infers desert / camping / mountain / classes safely', () => {
    assert.equal(
      inferCategoryFromLegacy({ tripType: 'Desert Expedition' }),
      'Desert Drives',
    );
    assert.equal(
      inferCategoryFromLegacy({ title: 'Overnight Camp Liwa' }),
      'Campings',
    );
    assert.equal(
      inferCategoryFromLegacy({ tripType: 'Mountain Traverse' }),
      'Mountain Drives',
    );
    assert.equal(
      inferCategoryFromLegacy({ title: 'Off-road training clinic' }),
      'Off-Road Classes',
    );
  });

  it('falls back to Events for ambiguous legacy rows', () => {
    assert.equal(
      inferCategoryFromLegacy({ tripType: 'Night Drive' }),
      'Events',
    );
    assert.equal(inferCategoryFromLegacy({ tripType: 'Crossing' }), 'Events');
  });

  it('assertTripCategory rejects invalid values and remaps legacy', () => {
    assert.throws(() => assertTripCategory('Beach'), /Invalid drive category/);
    assert.equal(assertTripCategory('Trips & Events'), 'Events');
    assert.equal(assertTripCategory('Camping Drives'), 'Campings');
  });

  it('assertTripCategories accepts multi-select and dedupes', () => {
    assert.deepEqual(
      assertTripCategories({
        categories: ['Desert Drives', 'Events', 'Desert Drives'],
      }),
      ['Desert Drives', 'Events'],
    );
    assert.deepEqual(
      assertTripCategories({ category: 'Camping Drives' }),
      ['Campings'],
    );
    assert.throws(
      () => assertTripCategories({}),
      /Select at least one trip category/,
    );
  });
});

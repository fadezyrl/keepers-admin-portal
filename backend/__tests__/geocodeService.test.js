const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeQuery,
  pickResult,
  matchLandmark,
} = require('../src/services/geocodeService');

describe('geocodeService', () => {
  it('normalizes place queries', () => {
    assert.equal(normalizeQuery('  Al   qudra  '), 'Al qudra');
    assert.equal(normalizeQuery(null), '');
    assert.equal(normalizeQuery('x'), 'x');
  });

  it('matches curated UAE landmarks like Al Qudra', () => {
    const hit = matchLandmark('Al qudra');
    assert.ok(hit);
    assert.equal(hit.source, 'landmark');
    assert.ok(Math.abs(hit.latitude - 24.84982) < 0.01);
    assert.ok(Math.abs(hit.longitude - 55.34503) < 0.01);
  });

  it('prefers UAE results when available', () => {
    const hit = pickResult(
      [
        {
          name: 'Somewhere Else',
          latitude: 1,
          longitude: 2,
          country_code: 'US',
        },
        {
          name: 'Al Qudra',
          latitude: 24.8,
          longitude: 55.3,
          country_code: 'AE',
          admin1: 'Dubai',
        },
      ],
      'AE',
    );
    assert.equal(hit.latitude, 24.8);
    assert.equal(hit.longitude, 55.3);
    assert.equal(hit.countryCode, 'AE');
    assert.equal(hit.label, 'Al Qudra');
  });

  it('falls back to first valid result', () => {
    const hit = pickResult(
      [{ name: 'Paris', latitude: 48.8, longitude: 2.3, country_code: 'FR' }],
      'AE',
    );
    assert.equal(hit.latitude, 48.8);
    assert.equal(hit.label, 'Paris');
  });

  it('rejects empty or zero coords', () => {
    assert.equal(pickResult([], 'AE'), null);
    assert.equal(
      pickResult([{ name: 'Null Island', latitude: 0, longitude: 0 }], 'AE'),
      null,
    );
  });
});

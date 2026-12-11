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
  },
};

const { assessActivities, normalizeWeather } = require('../src/services/radarService');

describe('radarService.assessActivities', () => {
  it('flags desert caution for high wind', () => {
    const results = assessActivities({
      precipitationProbabilityMax: 10,
      windSpeedMaxKmH: 55,
      condition: 'Clear',
    });
    const desert = results.find((r) => r.activity === 'desert');
    assert.equal(desert.status, 'caution');
    assert.match(desert.disclaimer, /not a safety guarantee/i);
  });

  it('marks favorable camping under calm conditions', () => {
    const results = assessActivities({
      precipitationProbabilityMax: 10,
      windSpeedMaxKmH: 15,
      condition: 'Clear',
    });
    const camping = results.find((r) => r.activity === 'camping');
    assert.equal(camping.status, 'favorable');
  });
});

describe('radarService.normalizeWeather', () => {
  it('normalizes day payload', () => {
    const n = normalizeWeather(null, {
      date: '2026-12-11',
      temperatureMaxC: 32,
      precipitationProbabilityMax: 20,
      windSpeedMaxKmH: 18,
      condition: 'Clear sky',
    });
    assert.equal(n.temperatureMaxC, 32);
    assert.equal(n.condition, 'Clear sky');
  });
});

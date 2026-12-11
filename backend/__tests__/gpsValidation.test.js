/**
 * P3 GPS validation unit tests (no DB).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  haversineMeters,
  isValidLatLng,
  sanitizeGpsSample,
  filterTrackSamples,
  computeTrackMetrics,
} = require('../src/utils/gpsValidation');

describe('gpsValidation.isValidLatLng', () => {
  it('rejects null island and out of range', () => {
    assert.equal(isValidLatLng(0, 0), false);
    assert.equal(isValidLatLng(91, 54), false);
    assert.equal(isValidLatLng(24.4, 54.3), true);
  });
});

describe('gpsValidation.sanitizeGpsSample', () => {
  it('accepts a valid sample', () => {
    const s = sanitizeGpsSample({
      lat: 24.45,
      lng: 54.37,
      t: Date.now(),
      accuracy: 12,
    });
    assert.ok(s);
    assert.equal(s.lat, 24.45);
  });

  it('rejects poor accuracy', () => {
    const s = sanitizeGpsSample({
      lat: 24.45,
      lng: 54.37,
      t: Date.now(),
      accuracy: 500,
    });
    assert.equal(s, null);
  });

  it('rejects teleport jumps', () => {
    const t0 = Date.now();
    const prev = { lat: 24.45, lng: 54.37, t: t0 };
    const s = sanitizeGpsSample(
      { lat: 25.2, lng: 55.3, t: t0 + 1000, accuracy: 10 },
      prev,
    );
    assert.equal(s, null);
  });
});

describe('gpsValidation.computeTrackMetrics', () => {
  it('computes distance and duration for two nearby points', () => {
    const t0 = Date.now() - 10000;
    const a = { lat: 24.45, lng: 54.37, t: t0, accuracy: 8 };
    const b = {
      lat: 24.4505,
      lng: 54.3705,
      t: t0 + 10000,
      accuracy: 8,
    };
    const metrics = computeTrackMetrics([a, b]);
    assert.equal(metrics.pointCount, 2);
    assert.ok(metrics.distanceM > 0);
    assert.equal(metrics.durationSeconds, 10);
    assert.ok(haversineMeters(a.lat, a.lng, b.lat, b.lng) > 0);
  });

  it('filters invalid samples from track', () => {
    const points = filterTrackSamples([
      { lat: 0, lng: 0, t: Date.now() },
      { lat: 24.45, lng: 54.37, t: Date.now(), accuracy: 10 },
    ]);
    assert.equal(points.length, 1);
  });
});

/**
 * GPS sample validation for P3 route recording / live convoy.
 * Pure helpers — reject clearly invalid samples; never invent coordinates.
 */

const MAX_ACCURACY_M = 80;
const MAX_JUMP_MPS = 55; // ~198 km/h — reject teleport/spikes for off-road
const MIN_MOVE_M = 2; // ignore GPS jitter for distance

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/** Haversine distance in meters. */
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

function isValidLatLng(lat, lng) {
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return false;
  if (lat === 0 && lng === 0) return false; // null island
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return true;
}

/**
 * Normalize a client sample. Returns null if rejected.
 * @param {object} sample
 * @param {object|null} previous accepted sample
 */
function sanitizeGpsSample(sample, previous = null) {
  if (!sample || typeof sample !== 'object') return null;
  const lat = Number(sample.lat ?? sample.latitude);
  const lng = Number(sample.lng ?? sample.longitude);
  if (!isValidLatLng(lat, lng)) return null;

  const accuracy =
    sample.accuracy != null || sample.acc != null
      ? Number(sample.accuracy ?? sample.acc)
      : null;
  if (accuracy != null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_ACCURACY_M)) {
    return null;
  }

  let t = sample.t ?? sample.timestamp ?? sample.recordedAt;
  if (t == null) t = Date.now();
  if (typeof t === 'string') t = Date.parse(t);
  t = Number(t);
  if (!Number.isFinite(t)) return null;
  // Reject future skew > 5 min or ancient (> 7 days) relative to now for live ingest
  const now = Date.now();
  if (t > now + 5 * 60 * 1000) return null;
  if (t < now - 7 * 24 * 60 * 60 * 1000) return null;

  const spd =
    sample.spd != null || sample.speed != null
      ? Number(sample.spd ?? sample.speed)
      : null;

  const normalized = {
    lat,
    lng,
    t,
    acc: accuracy,
    spd: Number.isFinite(spd) && spd >= 0 ? spd : null,
  };

  if (previous && isValidLatLng(previous.lat, previous.lng) && previous.t) {
    const dtSec = (normalized.t - previous.t) / 1000;
    if (dtSec < 0) return null;
    if (dtSec > 0) {
      const dist = haversineMeters(previous.lat, previous.lng, lat, lng);
      const speed = dist / dtSec;
      if (speed > MAX_JUMP_MPS) return null;
    }
  }

  return normalized;
}

function filterTrackSamples(samples) {
  const out = [];
  let prev = null;
  for (const raw of Array.isArray(samples) ? samples : []) {
    const s = sanitizeGpsSample(raw, prev);
    if (!s) continue;
    out.push(s);
    prev = s;
  }
  return out;
}

function computeTrackMetrics(samples) {
  const points = filterTrackSamples(samples);
  if (points.length === 0) {
    return {
      pointCount: 0,
      distanceM: 0,
      durationSeconds: 0,
      avgSpeedMps: null,
      points,
    };
  }
  let distanceM = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = haversineMeters(
      points[i - 1].lat,
      points[i - 1].lng,
      points[i].lat,
      points[i].lng,
    );
    if (d >= MIN_MOVE_M) distanceM += d;
  }
  const durationSeconds = Math.max(
    0,
    Math.round((points[points.length - 1].t - points[0].t) / 1000),
  );
  const avgSpeedMps =
    durationSeconds > 0 ? Number((distanceM / durationSeconds).toFixed(4)) : null;
  return {
    pointCount: points.length,
    distanceM: Number(distanceM.toFixed(2)),
    durationSeconds,
    avgSpeedMps,
    points,
  };
}

module.exports = {
  MAX_ACCURACY_M,
  MAX_JUMP_MPS,
  haversineMeters,
  isValidLatLng,
  sanitizeGpsSample,
  filterTrackSamples,
  computeTrackMetrics,
};

/**
 * Keepers Radar — adventure conditions system (Vision 2030 §5).
 * Combines Open-Meteo weather + approved community scouting signals.
 * Never presents forecasts as safety guarantees. Not vehicle-to-vehicle radar.
 */
const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission } = require('../middleware/auth');
const { isValidLatLng } = require('../utils/gpsValidation');

const ACTIVITY_HINTS = {
  desert: {
    favorable: (w) => w && w.precipitationProbabilityMax < 30 && (w.windSpeedMaxKmH || 0) < 45,
    caution: (w) => w && ((w.windSpeedMaxKmH || 0) >= 45 || (w.precipitationProbabilityMax || 0) >= 50),
  },
  mountain: {
    favorable: (w) => w && w.precipitationProbabilityMax < 20 && !String(w.condition || '').toLowerCase().includes('thunder'),
    caution: (w) => w && (w.precipitationProbabilityMax >= 40 || String(w.condition || '').toLowerCase().includes('rain')),
  },
  camping: {
    favorable: (w) => w && (w.windSpeedMaxKmH || 0) < 35 && w.precipitationProbabilityMax < 40,
    caution: (w) => w && (w.windSpeedMaxKmH || 0) >= 40,
  },
  kayaking: {
    favorable: (w) => w && (w.windSpeedMaxKmH || 0) < 25 && w.precipitationProbabilityMax < 30,
    caution: (w) => w && ((w.windSpeedMaxKmH || 0) >= 30 || w.precipitationProbabilityMax >= 50),
  },
};

function assessActivities(dayForecast) {
  const results = [];
  for (const [activity, rules] of Object.entries(ACTIVITY_HINTS)) {
    let status = 'unknown';
    if (!dayForecast) status = 'unknown';
    else if (rules.caution(dayForecast)) status = 'caution';
    else if (rules.favorable(dayForecast)) status = 'favorable';
    else status = 'mixed';
    results.push({
      activity,
      status,
      disclaimer: 'Heuristic suggestion only — not a safety guarantee.',
    });
  }
  return results;
}

async function getNearbyCommunityReports(lat, lng, radiusKm = 50) {
  // Approximate bounding box (not precise geodesic) for nearby approved reports
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.cos((lat * Math.PI) / 180) || 1);
  const res = await query(
    `SELECT id, title, observation_type, condition_notes, terrain_notes, obstacle_notes,
            latitude, longitude, observed_at, verification_label, status
     FROM scouting_reports
     WHERE deleted_at IS NULL
       AND status = 'approved'
       AND latitude BETWEEN $1 AND $2
       AND longitude BETWEEN $3 AND $4
     ORDER BY observed_at DESC
     LIMIT 25`,
    [lat - dLat, lat + dLat, lng - dLng, lng + dLng],
  );
  return res.rows.map((r) => ({
    id: r.id,
    title: r.title,
    observationType: r.observation_type,
    conditionNotes: r.condition_notes,
    terrainNotes: r.terrain_notes,
    obstacleNotes: r.obstacle_notes,
    latitude: r.latitude,
    longitude: r.longitude,
    observedAt: r.observed_at,
    verificationLabel: r.verification_label,
    isOfficialSafetyFact: r.verification_label === 'verified',
    source: 'community_scouting',
  }));
}

async function getRadar(actor, queryParams = {}) {
  assertPermission(actor, 'adventure.radar.read');
  let lat = queryParams.latitude != null ? Number(queryParams.latitude) : null;
  let lng = queryParams.longitude != null ? Number(queryParams.longitude) : null;
  let label = queryParams.label || null;
  let routeId = queryParams.routeId || null;
  let tripId = queryParams.tripId || null;

  if (routeId) {
    const route = await query(
      `SELECT title, center_latitude, center_longitude, region
       FROM adventure_routes WHERE id = $1 AND deleted_at IS NULL AND status = 'published'`,
      [routeId],
    );
    if (route.rows[0]) {
      lat = lat ?? route.rows[0].center_latitude;
      lng = lng ?? route.rows[0].center_longitude;
      label = label || route.rows[0].title || route.rows[0].region;
    }
  }
  if (tripId && (lat == null || lng == null)) {
    const trip = await query(
      `SELECT title, latitude, longitude, location_label
       FROM trips WHERE id = $1 AND deleted_at IS NULL`,
      [tripId],
    );
    if (trip.rows[0]) {
      lat = lat ?? trip.rows[0].latitude;
      lng = lng ?? trip.rows[0].longitude;
      label = label || trip.rows[0].location_label || trip.rows[0].title;
    }
  }

  if (!isValidLatLng(lat, lng)) {
    throw new AppError(
      400,
      'LOCATION_REQUIRED',
      'Valid latitude/longitude, routeId, or tripId with coordinates is required',
    );
  }

  let weather = null;
  let weatherError = null;
  try {
    weather = await fetchOpenMeteoDirect(lat, lng);
  } catch (err) {
    weatherError = err.message || 'Weather unavailable';
  }

  const day =
    weather?.day ||
    weather?.forecastDay ||
    (Array.isArray(weather?.daily) ? weather.daily[0] : null) ||
    weather;

  const communityReports = await getNearbyCommunityReports(lat, lng);
  const asOf = new Date().toISOString();

  return {
    asOf,
    location: { latitude: lat, longitude: lng, label: label || null },
    weather: weather
      ? {
          ...normalizeWeather(weather, day),
          source: 'Open-Meteo',
          sourceUrl: 'https://open-meteo.com/',
        }
      : null,
    weatherError,
    activityAssessments: assessActivities(normalizeWeather(weather, day)),
    communityReports,
    disclaimers: [
      'Keepers Radar provides informational adventure conditions only.',
      'Forecasts are not a guarantee of safety.',
      'Unverified community reports are not official safety facts.',
      'Contact local emergency services for life-threatening emergencies.',
      'This is not vehicle-to-vehicle radar or obstacle detection.',
    ],
  };
}

function normalizeWeather(weather, day) {
  if (!weather && !day) return null;
  const d = day || weather;
  return {
    date: d.date || d.time || null,
    temperatureMaxC: d.temperatureMaxC ?? d.tempMax ?? d.temperature_2m_max ?? null,
    temperatureMinC: d.temperatureMinC ?? d.tempMin ?? d.temperature_2m_min ?? null,
    precipitationProbabilityMax:
      d.precipitationProbabilityMax ?? d.precipitation_probability_max ?? d.pop ?? null,
    windSpeedMaxKmH: d.windSpeedMaxKmH ?? d.wind_speed_10m_max ?? d.windMax ?? null,
    condition: d.condition || d.weathercodeLabel || d.summary || null,
    sunrise: d.sunrise || null,
    sunset: d.sunset || null,
  };
}

async function fetchOpenMeteoDirect(lat, lng) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
    `&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max,windspeed_10m_max,sunrise,sunset` +
    `&timezone=auto&forecast_days=3`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const data = await res.json();
  const i = 0;
  const code = data.daily?.weathercode?.[i];
  return {
    day: {
      date: data.daily?.time?.[i],
      temperatureMaxC: data.daily?.temperature_2m_max?.[i],
      temperatureMinC: data.daily?.temperature_2m_min?.[i],
      precipitationProbabilityMax: data.daily?.precipitation_probability_max?.[i],
      windSpeedMaxKmH: data.daily?.windspeed_10m_max?.[i],
      sunrise: data.daily?.sunrise?.[i],
      sunset: data.daily?.sunset?.[i],
      condition: code != null ? `WMO ${code}` : null,
    },
  };
}

module.exports = {
  getRadar,
  assessActivities,
  normalizeWeather,
};

/**
 * Place-name → coordinates for Keepers drives.
 * Order: curated UAE landmarks → Nominatim (OSM) → Open-Meteo.
 * Never invents coords when all providers miss.
 */

const DEFAULT_COUNTRY = 'AE';
const FETCH_TIMEOUT_MS = 6000;
const NOMINATIM_UA = 'KeepersAdventures/1.0 (drive-weather; contact: support@keepers)';

/** Common UAE trail / meetup names used by Keepers (not exhaustive). */
const UAE_LANDMARKS = [
  {
    keys: ['al qudra', 'alqudra', 'qudra lakes', 'qudra cycle', 'al qudra lake'],
    latitude: 24.84982,
    longitude: 55.34503,
    label: 'Al Qudra, Dubai',
  },
  {
    keys: ['fossil rock', 'fossil rocks'],
    latitude: 25.0095,
    longitude: 55.793,
    label: 'Fossil Rock, Sharjah',
  },
  {
    keys: ['big red', 'big red dune'],
    latitude: 24.8167,
    longitude: 55.35,
    label: 'Big Red, Dubai',
  },
  {
    keys: ['marooned', 'marooned island'],
    latitude: 24.89,
    longitude: 54.9,
    label: 'Marooned Island area',
  },
  {
    keys: ['lahbab', 'al lahbab'],
    latitude: 24.833,
    longitude: 55.35,
    label: 'Lahbab, Dubai',
  },
  {
    keys: ['sweihan'],
    latitude: 24.4667,
    longitude: 55.3333,
    label: 'Sweihan, Abu Dhabi',
  },
  {
    keys: ['liwa', 'moreeb', 'tel moreeb'],
    latitude: 23.1333,
    longitude: 53.7833,
    label: 'Liwa / Moreeb, Abu Dhabi',
  },
  {
    keys: ['hatta'],
    latitude: 24.796,
    longitude: 56.116,
    label: 'Hatta, Dubai',
  },
  {
    keys: ['jebel jais', 'jebel jays'],
    latitude: 25.955,
    longitude: 56.152,
    label: 'Jebel Jais, Ras Al Khaimah',
  },
];

function normalizeQuery(raw) {
  if (raw == null) return '';
  return String(raw).trim().replace(/\s+/g, ' ');
}

function normalizeKey(raw) {
  return normalizeQuery(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchLandmark(placeName) {
  const key = normalizeKey(placeName);
  if (!key) return null;
  for (const landmark of UAE_LANDMARKS) {
    if (landmark.keys.some((k) => key.includes(k) || k.includes(key))) {
      return {
        latitude: landmark.latitude,
        longitude: landmark.longitude,
        label: landmark.label,
        countryCode: 'AE',
        admin1: null,
        source: 'landmark',
      };
    }
  }
  return null;
}

async function fetchJson(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', ...headers },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pickOpenMeteoResult(results, preferredCountry) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const preferred = preferredCountry
    ? results.find(
        (r) =>
          String(r.country_code || '').toUpperCase() ===
          String(preferredCountry).toUpperCase(),
      )
    : null;
  const chosen = preferred || results[0];
  const lat = chosen?.latitude != null ? Number(chosen.latitude) : null;
  const lon = chosen?.longitude != null ? Number(chosen.longitude) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat === 0 && lon === 0) return null;
  return {
    latitude: lat,
    longitude: lon,
    label: chosen.name || null,
    countryCode: chosen.country_code || null,
    admin1: chosen.admin1 || null,
    source: 'open-meteo',
  };
}

function pickNominatimResult(results) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const chosen = results[0];
  const lat = chosen?.lat != null ? Number(chosen.lat) : null;
  const lon = chosen?.lon != null ? Number(chosen.lon) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat === 0 && lon === 0) return null;
  return {
    latitude: lat,
    longitude: lon,
    label: chosen.display_name
      ? String(chosen.display_name).split(',').slice(0, 2).join(',').trim()
      : chosen.name || null,
    countryCode: chosen.address?.country_code
      ? String(chosen.address.country_code).toUpperCase()
      : 'AE',
    admin1: chosen.address?.state || null,
    source: 'nominatim',
  };
}

async function geocodeNominatim(name) {
  const params = new URLSearchParams({
    q: name,
    format: 'json',
    limit: '5',
    countrycodes: 'ae',
    addressdetails: '1',
  });
  const payload = await fetchJson(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    { 'User-Agent': NOMINATIM_UA },
  );
  return pickNominatimResult(payload);
}

async function geocodeOpenMeteo(name, countryCode) {
  const queries = [name];
  const lower = name.toLowerCase();
  if (!/\b(uae|dubai|abu dhabi|sharjah)\b/i.test(lower)) {
    queries.push(`${name}, UAE`);
  }

  for (const q of queries) {
    const params = new URLSearchParams({
      name: q,
      count: '5',
      language: 'en',
      format: 'json',
    });
    if (countryCode) params.set('countryCode', countryCode);
    const payload = await fetchJson(
      `https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`,
    );
    const hit = pickOpenMeteoResult(payload?.results, countryCode);
    if (hit) return hit;
  }

  const worldwide = new URLSearchParams({
    name,
    count: '5',
    language: 'en',
    format: 'json',
  });
  const payload = await fetchJson(
    `https://geocoding-api.open-meteo.com/v1/search?${worldwide.toString()}`,
  );
  return pickOpenMeteoResult(payload?.results, DEFAULT_COUNTRY);
}

/**
 * Resolve a free-text place to lat/lng.
 * @param {string} placeName
 * @param {{ countryCode?: string|null }} [opts]
 */
async function geocodePlace(placeName, opts = {}) {
  const name = normalizeQuery(placeName);
  if (!name || name.length < 2) return null;

  const landmark = matchLandmark(name);
  if (landmark) return landmark;

  const countryCode =
    opts.countryCode === null
      ? null
      : normalizeQuery(opts.countryCode || DEFAULT_COUNTRY) || DEFAULT_COUNTRY;

  const nominatim = await geocodeNominatim(name);
  if (nominatim) return nominatim;

  return geocodeOpenMeteo(name, countryCode);
}

module.exports = {
  geocodePlace,
  normalizeQuery,
  matchLandmark,
  pickResult: pickOpenMeteoResult,
  pickOpenMeteoResult,
  pickNominatimResult,
  UAE_LANDMARKS,
};

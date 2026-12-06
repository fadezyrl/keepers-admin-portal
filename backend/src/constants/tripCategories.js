/**
 * Official Keepers Adventures trip categories.
 * Display `name` values are stable API/UI identifiers; `code` is the DB key.
 */

const TRIP_CATEGORY_CATALOG = Object.freeze([
  {
    code: 'desert_drives',
    name: 'Desert Drives',
    description: 'Desert driving adventures and dune exploration.',
    displayOrder: 10,
  },
  {
    code: 'mountain_drives',
    name: 'Mountain Drives',
    description: 'Mountain routes, high-altitude drives and mountain adventures.',
    displayOrder: 20,
  },
  {
    code: 'campings',
    name: 'Campings',
    description: 'Camping trips, outdoor stays and overnight adventures.',
    displayOrder: 30,
  },
  {
    code: 'off_road_classes',
    name: 'Off-Road Classes',
    description:
      'Driving lessons, off-road training, practical sessions and skill development.',
    displayOrder: 40,
  },
  {
    code: 'cross_countries_trips',
    name: 'Cross-Countries Trips',
    description:
      'Adventures involving travel across countries and international routes.',
    displayOrder: 50,
  },
  {
    code: 'events',
    name: 'Events',
    description:
      'Community gatherings, special activities, organized events and other Keepers experiences.',
    displayOrder: 60,
  },
]);

const TRIP_CATEGORIES = Object.freeze(
  TRIP_CATEGORY_CATALOG.map((item) => item.name),
);

const TRIP_CATEGORY_SET = new Set(TRIP_CATEGORIES);

const LEGACY_CATEGORY_MAP = Object.freeze({
  'Camping Drives': 'Campings',
  'Trips & Events': 'Events',
});

function normalizeTripCategoryName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return LEGACY_CATEGORY_MAP[trimmed] || trimmed;
}

function isValidTripCategory(value) {
  const normalized = normalizeTripCategoryName(value);
  return Boolean(normalized && TRIP_CATEGORY_SET.has(normalized));
}

/**
 * Best-effort historical mapping from free-text trip_type / title / destination.
 */
function inferCategoryFromLegacy({ tripType, title, destination } = {}) {
  const hay = `${tripType || ''} ${title || ''} ${destination || ''}`.toLowerCase();
  if (/\b(class|lesson|training|clinic|workshop|skill)\b/.test(hay)) {
    return 'Off-Road Classes';
  }
  if (/\b(cross.?countr|international|oman|saudi|border)\b/.test(hay)) {
    return 'Cross-Countries Trips';
  }
  if (/\b(camp|camping|overnight|bivouac)\b/.test(hay)) {
    return 'Campings';
  }
  if (/\b(mountain|mountains|wadi|jebel|traverse|highland)\b/.test(hay)) {
    return 'Mountain Drives';
  }
  if (/\b(desert|dune|rub.?al.?khali|liwa|empty quarter)\b/.test(hay)) {
    return 'Desert Drives';
  }
  if (/\b(event|gala|meetup|gathering|community)\b/.test(hay)) {
    return 'Events';
  }
  return 'Events';
}

function assertTripCategory(value, { required = true } = {}) {
  if (value == null || value === '') {
    if (required) {
      const err = new Error('Drive category is required');
      err.status = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }
    return null;
  }
  const normalized = normalizeTripCategoryName(value);
  if (!normalized || !TRIP_CATEGORY_SET.has(normalized)) {
    const err = new Error(
      `Invalid drive category. Allowed: ${TRIP_CATEGORIES.join(', ')}`,
    );
    err.status = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  return normalized;
}

/**
 * Normalize payload.categories[] and/or legacy payload.category into a unique
 * ordered list of official names (min 1 when required).
 */
function assertTripCategories(payload, { required = true } = {}) {
  const raw = [];
  if (Array.isArray(payload?.categories)) {
    raw.push(...payload.categories);
  }
  if (payload?.category != null && payload.category !== '') {
    raw.push(payload.category);
  }

  const unique = [];
  const seen = new Set();
  for (const item of raw) {
    const name = assertTripCategory(item, { required: false });
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }

  if (!unique.length) {
    if (required) {
      const err = new Error('Select at least one trip category');
      err.status = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }
    return [];
  }
  return unique;
}

module.exports = {
  TRIP_CATEGORY_CATALOG,
  TRIP_CATEGORIES,
  TRIP_CATEGORY_SET,
  LEGACY_CATEGORY_MAP,
  normalizeTripCategoryName,
  isValidTripCategory,
  inferCategoryFromLegacy,
  assertTripCategory,
  assertTripCategories,
};

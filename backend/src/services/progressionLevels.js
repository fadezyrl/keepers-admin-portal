/**
 * Driver progression helpers — 21 levels across 7 rank groups.
 * Club RBAC roles (pre_marshall / marshall) remain separate.
 */

const {
  RANK_GROUP_DISPLAY_NAMES,
} = require('../constants/roleDisplay');

const RANK_GROUP_LABELS = {
  ...RANK_GROUP_DISPLAY_NAMES,
};

/** Ordered rank groups for cumulative stage gates (index 0 = Junior). */
const RANK_GROUP_ORDER = [
  'junior',
  'intermediate',
  'intermediate_plus',
  'advanced',
  'advanced_plus',
  'pre_marshall',
  'marshall',
];

/**
 * Default lifetime completed-drive gates within each rank group:
 * Stage 2 @ 3, Stage 3 @ 6, next rank Stage 1 @ 15 (from group base).
 */
const DEFAULT_STAGE_THRESHOLDS = [3, 6, 15];

function normalizeStageThresholds(raw) {
  const fallback = [...DEFAULT_STAGE_THRESHOLDS];
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  const parsed = raw.slice(0, 3).map((n) => Number(n));
  if (parsed.some((n) => !Number.isFinite(n) || n < 0)) return fallback;
  if (!(parsed[0] <= parsed[1] && parsed[1] <= parsed[2])) return fallback;
  return parsed;
}

/**
 * Lifetime completed_trips required to REACH a level (stage within rank group).
 * completed_trips is never reset on promotion — gates are absolute/cumulative.
 */
function minTripsToReachLevel(rankGroup, levelNumber, thresholds = DEFAULT_STAGE_THRESHOLDS) {
  const t = normalizeStageThresholds(thresholds);
  const g = RANK_GROUP_ORDER.indexOf(String(rankGroup || ''));
  if (g < 0) return 0;
  const stage = Number(levelNumber) || 1;
  const base = g * t[2];
  if (stage <= 1) return base;
  if (stage === 2) return base + t[0];
  return base + t[1];
}

function stageLabelForLevel(rankGroup, levelNumber) {
  const groupLabel = RANK_GROUP_LABELS[rankGroup] || rankGroup || 'Driver';
  const stage = Number(levelNumber);
  if (!Number.isFinite(stage) || stage < 1) return groupLabel;
  return `${groupLabel} Stage ${stage}`;
}

/** Legacy codes / display names → canonical level code */
const LEGACY_LEVEL_ALIASES = {
  junior: 'junior_1',
  intermediate: 'intermediate_1',
  advanced: 'advanced_1',
  marshall: 'marshall_1',
  ranger: 'marshall_1',
  pre_marshall: 'pre_marshall_1',
  premarshall: 'pre_marshall_1',
  pre_ranger: 'pre_marshall_1',
  preranger: 'pre_marshall_1',
};

const ROLE_TRIGGER_LEVELS = {
  pre_marshall_1: 'pre_marshall',
  marshall_1: 'marshall',
};

/**
 * Driving levels members may declare at signup.
 * Strictly below Pre-Ranger (ranks 1–15). Excludes pre_marshall_* and marshall_*.
 */
const SIGNUP_ALLOWED_RANK_GROUPS = [
  'junior',
  'intermediate',
  'intermediate_plus',
  'advanced',
  'advanced_plus',
];

const SIGNUP_LEVEL_CODES = [
  'junior_1',
  'junior_2',
  'junior_3',
  'intermediate_1',
  'intermediate_2',
  'intermediate_3',
  'intermediate_plus_1',
  'intermediate_plus_2',
  'intermediate_plus_3',
  'advanced_1',
  'advanced_2',
  'advanced_3',
  'advanced_plus_1',
  'advanced_plus_2',
  'advanced_plus_3',
];

const SIGNUP_LEVEL_CODE_SET = new Set(SIGNUP_LEVEL_CODES);

function normalizeLevelKey(value) {
  if (value == null) return '';
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/\+/g, '_plus_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Resolve a client-supplied level token to a canonical code.
 * Accepts codes (junior_2), names (Junior 2), and legacy aliases (junior).
 */
function resolveLevelCode(value) {
  if (!value) return null;
  const raw = String(value).trim();
  const lower = raw.toLowerCase();
  if (LEGACY_LEVEL_ALIASES[lower]) return LEGACY_LEVEL_ALIASES[lower];

  const normalized = normalizeLevelKey(raw);
  if (LEGACY_LEVEL_ALIASES[normalized]) return LEGACY_LEVEL_ALIASES[normalized];

  // "Intermediate+ 2" / "Pre-Ranger 1" / "Ranger Stage 2" → canonical codes
  const plusMatch = raw.match(
    /^(junior|intermediate\+|intermediate|advanced\+|advanced|pre-?marshall|pre-?ranger|marshall|ranger)\s*(?:stage\s*)?([123])$/i,
  );
  if (plusMatch) {
    let group = plusMatch[1].toLowerCase().replace(/-/g, '_');
    if (group === 'intermediate+') group = 'intermediate_plus';
    if (group === 'advanced+') group = 'advanced_plus';
    if (
      group === 'pre_marshall' ||
      group === 'pre_ranger' ||
      group === 'premarshall' ||
      group === 'preranger'
    ) {
      group = 'pre_marshall';
    }
    if (group === 'ranger' || group === 'marshall') group = 'marshall';
    return `${group}_${plusMatch[2]}`;
  }

  return normalized || null;
}

function formatLevel(row, thresholds = DEFAULT_STAGE_THRESHOLDS) {
  if (!row) return null;
  const rankGroup = row.rank_group || null;
  const levelNumber =
    row.level_number != null ? Number(row.level_number) : null;
  const computedMin = minTripsToReachLevel(rankGroup, levelNumber, thresholds);
  const storedMin =
    row.min_completed_trips != null ? Number(row.min_completed_trips) : null;
  return {
    id: row.id,
    code: row.code,
    name: row.display_name || row.name,
    displayName: row.display_name || row.name,
    stageLabel: stageLabelForLevel(rankGroup, levelNumber),
    rank: Number(row.rank),
    rankGroup,
    rankGroupLabel: RANK_GROUP_LABELS[rankGroup] || rankGroup || null,
    levelNumber,
    stageNumber: levelNumber,
    description: row.description || null,
    minCompletedTrips: storedMin != null ? storedMin : computedMin,
    minAverageRating:
      row.min_average_rating != null ? Number(row.min_average_rating) : null,
    isActive: row.is_active !== false,
  };
}

function clubRoleForLevelCode(code) {
  return ROLE_TRIGGER_LEVELS[code] || null;
}

function isSignupAllowedLevelCode(code) {
  const resolved = resolveLevelCode(code);
  if (!resolved) return false;
  return SIGNUP_LEVEL_CODE_SET.has(resolved);
}

/**
 * Resolve + authorize a signup-declared level.
 * Returns canonical code or throws with a clear message for callers.
 */
function resolveSignupLevelCode(value) {
  const resolved = resolveLevelCode(value);
  if (!resolved) {
    return { ok: false, code: null, reason: 'LEVEL_REQUIRED' };
  }
  if (!SIGNUP_LEVEL_CODE_SET.has(resolved)) {
    return { ok: false, code: resolved, reason: 'LEVEL_NOT_ALLOWED' };
  }
  return { ok: true, code: resolved, reason: null };
}

function signupLevelLabel(code) {
  const resolved = resolveLevelCode(code);
  if (!resolved || !SIGNUP_LEVEL_CODE_SET.has(resolved)) return null;
  const match = resolved.match(
    /^(junior|intermediate_plus|intermediate|advanced_plus|advanced)_([123])$/,
  );
  if (!match) return resolved;
  const groupLabel = RANK_GROUP_LABELS[match[1]] || match[1];
  return `${groupLabel} ${match[2]}`;
}

module.exports = {
  RANK_GROUP_LABELS,
  RANK_GROUP_ORDER,
  DEFAULT_STAGE_THRESHOLDS,
  LEGACY_LEVEL_ALIASES,
  ROLE_TRIGGER_LEVELS,
  SIGNUP_ALLOWED_RANK_GROUPS,
  SIGNUP_LEVEL_CODES,
  resolveLevelCode,
  formatLevel,
  normalizeStageThresholds,
  minTripsToReachLevel,
  stageLabelForLevel,
  clubRoleForLevelCode,
  isSignupAllowedLevelCode,
  resolveSignupLevelCode,
  signupLevelLabel,
};

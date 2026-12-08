/**
 * User-facing role / rank terminology.
 * Internal codes stay marshall / pre_marshall for permissions & FKs.
 */

const ROLE_DISPLAY_NAMES = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  marshall: 'Ranger',
  pre_marshall: 'Pre-Ranger',
  member: 'Member',
};

const RANK_GROUP_DISPLAY_NAMES = {
  junior: 'Junior',
  intermediate: 'Intermediate',
  intermediate_plus: 'Intermediate+',
  advanced: 'Advanced',
  advanced_plus: 'Advanced+',
  pre_marshall: 'Pre-Ranger',
  marshall: 'Ranger',
};

function roleDisplayName(code) {
  if (!code) return null;
  const key = String(code).trim().toLowerCase();
  return ROLE_DISPLAY_NAMES[key] || null;
}

function rankGroupDisplayName(rankGroup) {
  if (!rankGroup) return null;
  const key = String(rankGroup).trim().toLowerCase();
  return RANK_GROUP_DISPLAY_NAMES[key] || null;
}

/**
 * Rewrite legacy Marshall wording in free-text for display.
 * Safe for notifications/toasts that still contain old copy.
 */
function replaceMarshallTerminology(text) {
  if (text == null) return text;
  return String(text)
    .replace(/\bPre-Marshalls\b/g, 'Pre-Rangers')
    .replace(/\bPre-Marshall\b/g, 'Pre-Ranger')
    .replace(/\bpre-marshalls\b/gi, 'pre-rangers')
    .replace(/\bpre-marshall\b/gi, 'pre-ranger')
    .replace(/\bMarshalls\b/g, 'Rangers')
    .replace(/\bMarshall\b/g, 'Ranger')
    .replace(/\bmarshalls\b/g, 'rangers')
    .replace(/\bmarshall\b/g, 'ranger');
}

module.exports = {
  ROLE_DISPLAY_NAMES,
  RANK_GROUP_DISPLAY_NAMES,
  roleDisplayName,
  rankGroupDisplayName,
  replaceMarshallTerminology,
};

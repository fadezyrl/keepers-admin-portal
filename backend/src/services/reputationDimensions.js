const DRIVING_SKILLS = 'driving_skills';
const RESPECT_BEHAVIOUR = 'respect_behaviour';
const ATTENDANCE_PUNCTUALITY = 'attendance_punctuality';

const DIMENSION_LABELS = Object.freeze({
  [DRIVING_SKILLS]: 'Driving Skills',
  [RESPECT_BEHAVIOUR]: 'Respect & Behaviour',
  [ATTENDANCE_PUNCTUALITY]: 'Attendance & Punctuality',
});

/** Fallback mapping if dimension column is null (pre-migration safety). */
const CODE_DIMENSION_FALLBACK = Object.freeze({
  driving: DRIVING_SKILLS,
  safety: DRIVING_SKILLS,
  preparedness: DRIVING_SKILLS,
  driving_consistency: DRIVING_SKILLS,
  teamwork: RESPECT_BEHAVIOUR,
  respect: RESPECT_BEHAVIOUR,
  communication: RESPECT_BEHAVIOUR,
  club_behaviour: RESPECT_BEHAVIOUR,
  responsibility: RESPECT_BEHAVIOUR,
});

function dimensionForCriterion(criterion = {}) {
  if (
    criterion.dimension === DRIVING_SKILLS ||
    criterion.dimension === RESPECT_BEHAVIOUR
  ) {
    return criterion.dimension;
  }
  return CODE_DIMENSION_FALLBACK[criterion.code] || null;
}

function round1(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

/**
 * Build a rated dimension from per-criterion averages.
 * Average is the mean of criterion averages that have sampleSize > 0.
 * sampleSize is the max criterion sample (approx. trips rated), not sum (avoids double-count).
 */
function buildRatedDimension(code, criteriaAverages) {
  const items = (criteriaAverages || []).filter(
    (c) => dimensionForCriterion(c) === code && Number(c.sampleSize || 0) > 0,
  );
  const averages = items
    .map((c) => Number(c.average))
    .filter((n) => Number.isFinite(n));
  const sampleSize = items.reduce(
    (max, c) => Math.max(max, Number(c.sampleSize || 0)),
    0,
  );
  return {
    code,
    label: DIMENSION_LABELS[code],
    average:
      averages.length > 0
        ? round1(averages.reduce((a, b) => a + b, 0) / averages.length)
        : null,
    sampleSize,
    criteria: (criteriaAverages || [])
      .filter((c) => dimensionForCriterion(c) === code)
      .map((c) => ({
        criterionId: c.criterionId || c.id,
        code: c.code,
        name: c.name,
        average: c.average == null ? null : round1(c.average),
        sampleSize: Number(c.sampleSize || 0),
      })),
  };
}

function buildAttendanceDimension(punctuality) {
  const p = punctuality || {
    early: 0,
    onTime: 0,
    late: 0,
    absent: 0,
    excused: 0,
    percentage: null,
    markedTotal: 0,
  };
  return {
    code: ATTENDANCE_PUNCTUALITY,
    label: DIMENSION_LABELS[ATTENDANCE_PUNCTUALITY],
    percentage: p.percentage == null ? null : Number(p.percentage),
    sampleSize: Number(p.markedTotal || 0),
    breakdown: {
      early: Number(p.early || 0),
      onTime: Number(p.onTime || 0),
      late: Number(p.late || 0),
      absent: Number(p.absent || 0),
      excused: Number(p.excused || 0),
    },
  };
}

function buildReputation({ categoryAverages = [], punctuality = null } = {}) {
  return {
    drivingSkills: buildRatedDimension(DRIVING_SKILLS, categoryAverages),
    respectBehaviour: buildRatedDimension(RESPECT_BEHAVIOUR, categoryAverages),
    attendancePunctuality: buildAttendanceDimension(punctuality),
  };
}

module.exports = {
  DRIVING_SKILLS,
  RESPECT_BEHAVIOUR,
  ATTENDANCE_PUNCTUALITY,
  DIMENSION_LABELS,
  CODE_DIMENSION_FALLBACK,
  dimensionForCriterion,
  buildRatedDimension,
  buildAttendanceDimension,
  buildReputation,
  round1,
};

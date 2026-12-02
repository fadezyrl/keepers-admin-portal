const { AppError } = require('../utils/AppError');

const ATTENDANCE_STATUSES = Object.freeze([
  'early',
  'on_time',
  'late',
  'absent',
  'excused',
]);

const PRESENT_STATUSES = Object.freeze(['early', 'on_time', 'late']);

function isPresentStatus(status) {
  return PRESENT_STATUSES.includes(status);
}

function attendedFromStatus(status) {
  return isPresentStatus(status);
}

/**
 * Resolve attendance_status from API payload.
 * Prefers attendanceStatus / attendance_status; falls back to attended boolean.
 */
function resolveAttendanceStatus(payload = {}) {
  const raw =
    payload.attendanceStatus ??
    payload.attendance_status ??
    payload.status ??
    null;

  if (raw != null && raw !== '') {
    const status = String(raw).trim().toLowerCase();
    if (!ATTENDANCE_STATUSES.includes(status)) {
      throw new AppError(
        400,
        'INVALID_ATTENDANCE_STATUS',
        `Attendance status must be one of: ${ATTENDANCE_STATUSES.join(', ')}`,
      );
    }
    return status;
  }

  if (payload.attended === false || payload.attended === 'false') {
    return 'absent';
  }
  if (payload.attended === true || payload.attended === 'true') {
    return 'on_time';
  }

  // Default for new marks when nothing provided
  return 'on_time';
}

function labelForStatus(status) {
  switch (status) {
    case 'early':
      return 'Early';
    case 'on_time':
      return 'On Time';
    case 'late':
      return 'Late';
    case 'absent':
      return 'Absent';
    case 'excused':
      return 'Excused';
    default:
      return 'Unknown';
  }
}

/**
 * Punctuality % = (early + on_time) / (early + on_time + late + absent)
 * Excused excluded from denominator (does not penalize or credit).
 */
function computePunctualityPercentage(counts) {
  const early = Number(counts.early || 0);
  const onTime = Number(counts.onTime || counts.on_time || 0);
  const late = Number(counts.late || 0);
  const absent = Number(counts.absent || 0);
  const scored = early + onTime + late + absent;
  if (scored <= 0) return null;
  const punctual = early + onTime;
  return Math.round((punctual / scored) * 1000) / 10;
}

module.exports = {
  ATTENDANCE_STATUSES,
  PRESENT_STATUSES,
  isPresentStatus,
  attendedFromStatus,
  resolveAttendanceStatus,
  labelForStatus,
  computePunctualityPercentage,
};

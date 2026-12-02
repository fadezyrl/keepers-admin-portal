/**
 * Attendance punctuality helpers.
 * Run: node --test __tests__/attendanceStatus.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  ATTENDANCE_STATUSES,
  attendedFromStatus,
  resolveAttendanceStatus,
  computePunctualityPercentage,
  labelForStatus,
} = require('../src/services/attendanceStatus');

describe('attendance status mapping', () => {
  it('exposes five approved statuses', () => {
    assert.deepEqual(ATTENDANCE_STATUSES, [
      'early',
      'on_time',
      'late',
      'absent',
      'excused',
    ]);
  });

  it('maps present statuses to attended=true', () => {
    assert.equal(attendedFromStatus('early'), true);
    assert.equal(attendedFromStatus('on_time'), true);
    assert.equal(attendedFromStatus('late'), true);
  });

  it('maps absent and excused to attended=false (excused excluded from completed trips)', () => {
    assert.equal(attendedFromStatus('absent'), false);
    assert.equal(attendedFromStatus('excused'), false);
  });

  it('resolves explicit status and legacy boolean', () => {
    assert.equal(resolveAttendanceStatus({ attendanceStatus: 'late' }), 'late');
    assert.equal(resolveAttendanceStatus({ attended: true }), 'on_time');
    assert.equal(resolveAttendanceStatus({ attended: false }), 'absent');
  });

  it('rejects invalid status', () => {
    assert.throws(
      () => resolveAttendanceStatus({ attendanceStatus: 'maybe' }),
      (err) => err.code === 'INVALID_ATTENDANCE_STATUS' && err.status === 400,
    );
  });

  it('computes punctuality excluding excused from denominator', () => {
    const pct = computePunctualityPercentage({
      early: 1,
      onTime: 1,
      late: 1,
      absent: 1,
      excused: 10,
    });
    // (1+1) / (1+1+1+1) = 50
    assert.equal(pct, 50);
  });

  it('labels statuses for UI', () => {
    assert.equal(labelForStatus('on_time'), 'On Time');
    assert.equal(labelForStatus('excused'), 'Excused');
  });
});

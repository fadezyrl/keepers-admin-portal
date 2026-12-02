/**
 * Member reputation dimension helpers.
 * Run: node --test __tests__/reputationDimensions.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  DRIVING_SKILLS,
  RESPECT_BEHAVIOUR,
  ATTENDANCE_PUNCTUALITY,
  dimensionForCriterion,
  buildRatedDimension,
  buildAttendanceDimension,
  buildReputation,
} = require('../src/services/reputationDimensions');

describe('dimensionForCriterion', () => {
  it('uses explicit dimension when present', () => {
    assert.equal(
      dimensionForCriterion({ code: 'teamwork', dimension: DRIVING_SKILLS }),
      DRIVING_SKILLS,
    );
  });

  it('falls back by code for historical rows without dimension', () => {
    assert.equal(dimensionForCriterion({ code: 'driving' }), DRIVING_SKILLS);
    assert.equal(dimensionForCriterion({ code: 'safety' }), DRIVING_SKILLS);
    assert.equal(dimensionForCriterion({ code: 'preparedness' }), DRIVING_SKILLS);
    assert.equal(dimensionForCriterion({ code: 'teamwork' }), RESPECT_BEHAVIOUR);
    assert.equal(dimensionForCriterion({ code: 'respect' }), RESPECT_BEHAVIOUR);
  });
});

describe('buildRatedDimension', () => {
  const criteria = [
    {
      code: 'driving',
      name: 'Driving',
      dimension: DRIVING_SKILLS,
      average: 4,
      sampleSize: 3,
    },
    {
      code: 'safety',
      name: 'Safety',
      dimension: DRIVING_SKILLS,
      average: 5,
      sampleSize: 2,
    },
    {
      code: 'teamwork',
      name: 'Teamwork',
      dimension: RESPECT_BEHAVIOUR,
      average: 3,
      sampleSize: 4,
    },
    {
      code: 'preparedness',
      name: 'Preparedness',
      dimension: DRIVING_SKILLS,
      average: null,
      sampleSize: 0,
    },
  ];

  it('averages only scored driving criteria and uses max sampleSize', () => {
    const driving = buildRatedDimension(DRIVING_SKILLS, criteria);
    assert.equal(driving.average, 4.5);
    assert.equal(driving.sampleSize, 3);
    assert.equal(driving.criteria.length, 3);
  });

  it('keeps respect pillar separate from driving', () => {
    const respect = buildRatedDimension(RESPECT_BEHAVIOUR, criteria);
    assert.equal(respect.average, 3);
    assert.equal(respect.sampleSize, 4);
  });
});

describe('buildAttendanceDimension', () => {
  it('mirrors punctuality breakdown and excludes inventing a rating average', () => {
    const attendance = buildAttendanceDimension({
      early: 2,
      onTime: 3,
      late: 1,
      absent: 1,
      excused: 2,
      percentage: 75,
      markedTotal: 9,
    });
    assert.equal(attendance.code, ATTENDANCE_PUNCTUALITY);
    assert.equal(attendance.percentage, 75);
    assert.equal(attendance.sampleSize, 9);
    assert.equal(attendance.breakdown.excused, 2);
    assert.equal(attendance.average, undefined);
  });
});

describe('buildReputation', () => {
  it('returns three distinct pillars', () => {
    const reputation = buildReputation({
      categoryAverages: [
        {
          code: 'driving',
          name: 'Driving',
          dimension: DRIVING_SKILLS,
          average: 4,
          sampleSize: 1,
        },
        {
          code: 'respect',
          name: 'Respect',
          dimension: RESPECT_BEHAVIOUR,
          average: 5,
          sampleSize: 1,
        },
      ],
      punctuality: {
        early: 1,
        onTime: 1,
        late: 0,
        absent: 0,
        excused: 1,
        percentage: 100,
        markedTotal: 3,
      },
    });

    assert.equal(reputation.drivingSkills.average, 4);
    assert.equal(reputation.respectBehaviour.average, 5);
    assert.equal(reputation.attendancePunctuality.percentage, 100);
    assert.equal(reputation.attendancePunctuality.breakdown.excused, 1);
  });
});

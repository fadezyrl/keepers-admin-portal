const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  summarizeProgress,
  verifyMediaSignature,
  mediaUrl,
} = require('../src/services/academyService');
const { LESSONS, MANUAL, LESSON_COUNT } = require('../src/data/academyCurriculum');

describe('academyCurriculum', () => {
  it('defines Volume 01 with 10 official lessons', () => {
    assert.equal(LESSON_COUNT, 10);
    assert.equal(MANUAL.slug, 'off-road-essentials-vol-01');
    assert.equal(MANUAL.tagline, 'Learn together. Explore together.');
    assert.match(MANUAL.disclaimer, /not a qualification/i);
    assert.match(MANUAL.vehicleGuidance, /owner.?s manual/i);
    assert.match(MANUAL.vehicleGuidance, /not engineering drawings/i);
  });

  it('preserves lesson titles and discussion prompts from the manual', () => {
    assert.deepEqual(
      LESSONS.map((l) => l.title),
      [
        'Tyre pressure',
        'Understanding 4WD',
        'Differential locks',
        'Recovery equipment',
        'Reading dunes',
        'Vehicle angles',
        'Rock crawling',
        'Navigation and scouting',
        'Suspension and maintenance',
        'Nature, camping and teamwork',
      ],
    );
    for (const lesson of LESSONS) {
      assert.ok(lesson.discussionPrompt.length > 10);
      assert.ok(lesson.sections.length >= 3);
      assert.equal(lesson.pageNumber, lesson.lessonNumber + 2);
    }
  });
});

describe('academyService.summarizeProgress', () => {
  it('marks not started when no lesson progress exists', () => {
    const lessons = [
      { id: 'a', slug: 'a', lessonNumber: 1, status: 'not_started' },
      { id: 'b', slug: 'b', lessonNumber: 2, status: 'not_started' },
    ];
    const summary = summarizeProgress(lessons);
    assert.equal(summary.overallStatus, 'not_started');
    assert.equal(summary.completedLessons, 0);
    assert.equal(summary.resumeLessonId, 'a');
  });

  it('resumes the most recent in-progress lesson', () => {
    const lessons = [
      {
        id: 'a',
        slug: 'a',
        lessonNumber: 1,
        status: 'completed',
        lastAccessedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'b',
        slug: 'b',
        lessonNumber: 2,
        status: 'in_progress',
        lastAccessedAt: '2026-01-03T00:00:00.000Z',
      },
      {
        id: 'c',
        slug: 'c',
        lessonNumber: 3,
        status: 'in_progress',
        lastAccessedAt: '2026-01-02T00:00:00.000Z',
      },
    ];
    const summary = summarizeProgress(lessons);
    assert.equal(summary.overallStatus, 'in_progress');
    assert.equal(summary.resumeLessonId, 'b');
    assert.equal(summary.percentComplete, 33);
  });

  it('marks completed when every lesson is done', () => {
    const lessons = [
      { id: 'a', slug: 'a', lessonNumber: 1, status: 'completed' },
      { id: 'b', slug: 'b', lessonNumber: 2, status: 'completed' },
    ];
    const summary = summarizeProgress(lessons);
    assert.equal(summary.overallStatus, 'completed');
    assert.equal(summary.percentComplete, 100);
  });
});

describe('academyService media signing', () => {
  it('creates verifiable signed media URLs', () => {
    const url = mediaUrl('pages/page-01.jpg');
    const parsed = new URL(url, 'https://example.test');
    assert.equal(parsed.pathname, '/academy/media');
    const pathParam = parsed.searchParams.get('path');
    const exp = parsed.searchParams.get('exp');
    const sig = parsed.searchParams.get('sig');
    assert.equal(pathParam, 'pages/page-01.jpg');
    assert.equal(verifyMediaSignature(pathParam, exp, sig), true);
    assert.equal(verifyMediaSignature(pathParam, exp, 'deadbeef'), false);
  });
});

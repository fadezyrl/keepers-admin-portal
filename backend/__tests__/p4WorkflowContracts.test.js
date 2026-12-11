/**
 * P4 workflow contract tests (no live database).
 * Remote Supabase from .env is NOT used — disposable local DB was unavailable.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('P4 workflow contracts (source + unit)', () => {
  it('trip attendance triggers passport/points integration', () => {
    const tripSrc = fs.readFileSync(
      path.join(__dirname, '../src/services/tripService.js'),
      'utf8',
    );
    const integ = fs.readFileSync(
      path.join(__dirname, '../src/services/communityIntegrationService.js'),
      'utf8',
    );
    assert.match(tripSrc, /onTripAttendanceConfirmed/);
    assert.match(integ, /first_adventure/);
    assert.match(integ, /idempotencyKey:\s*`trip_attendance:/);
  });

  it('post publication awards community stamp and points', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/communityService.js'),
      'utf8',
    );
    assert.match(src, /community_contributor/);
    assert.match(src, /idempotencyKey:\s*`community_post:/);
  });

  it('academy pass issues certificate stamp and points', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/academyAssessmentService.js'),
      'utf8',
    );
    assert.match(src, /academy_certificates/);
    assert.match(src, /academy_graduate/);
    assert.match(src, /idempotencyKey:\s*`academy_pass:/);
    assert.match(src, /type:\s*'academy'/);
  });

  it('marketplace seller update enforces ownership', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/marketplaceService.js'),
      'utf8',
    );
    assert.match(src, /async function updateMyListing/);
    assert.match(src, /Not your listing/);
    assert.match(src, /pending_review/);
  });

  it('reward redeem uses transaction and inventory guard', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/rewardsService.js'),
      'utf8',
    );
    assert.match(src, /async function redeemReward/);
    assert.match(src, /withTransaction/);
    assert.match(src, /OUT_OF_STOCK|INSUFFICIENT_POINTS/);
  });

  it('notification prefs persist P4 columns on profile update', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/memberService.js'),
      'utf8',
    );
    assert.match(src, /community = COALESCE\(\$7/);
    assert.match(src, /rewards = COALESCE\(\$8/);
    assert.match(src, /marketplace = COALESCE\(\$9/);
    assert.match(src, /academy = COALESCE\(\$10/);
  });

  it('gallery upload allows community.post and marketplace.sell', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/routes/contentRoutes.js'),
      'utf8',
    );
    assert.match(src, /community\.post/);
    assert.match(src, /marketplace\.sell/);
    assert.match(src, /canMemberGallery/);
  });

  it('listings/mine is registered before listings/:id', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/routes/marketplaceRoutes.js'),
      'utf8',
    );
    const mine = src.indexOf("'/listings/mine'");
    const byId = src.indexOf("'/listings/:id'");
    assert.ok(mine > -1 && byId > -1);
    assert.ok(mine < byId);
  });
});

describe('P4 academy scoring regression', () => {
  const { scoreAnswers } = require('../src/services/academyAssessmentService');

  it('prevents client self-grading to 100 with empty answers', () => {
    const questions = [
      { id: '1', correct_json: ['yes'], points: 5 },
      { id: '2', correct_json: ['no'], points: 5 },
    ];
    assert.equal(scoreAnswers(questions, {}).percent, 0);
    assert.equal(scoreAnswers(questions, { 1: 'yes', 2: 'no' }).percent, 100);
  });
});

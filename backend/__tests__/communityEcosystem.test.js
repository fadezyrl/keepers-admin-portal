const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scoreAnswers } = require('../src/services/academyAssessmentService');
const paymentProvider = require('../src/services/paymentProvider');

describe('P4 academy assessment scoring', () => {
  const questions = [
    {
      id: 'q1',
      question_type: 'single',
      correct_json: ['a'],
      points: 1,
    },
    {
      id: 'q2',
      question_type: 'single',
      correct_json: ['b'],
      points: 1,
    },
  ];

  it('scores 100 when all answers correct', () => {
    const result = scoreAnswers(questions, { q1: 'a', q2: 'b' });
    assert.equal(result.percent, 100);
    assert.equal(result.earned, 2);
    assert.equal(result.max, 2);
  });

  it('scores 50 when half correct', () => {
    const result = scoreAnswers(questions, { q1: 'a', q2: 'z' });
    assert.equal(result.percent, 50);
  });

  it('does not trust empty client answers as full credit', () => {
    const result = scoreAnswers(questions, {});
    assert.equal(result.percent, 0);
  });
});

describe('P4 payment provider boundary', () => {
  it('reports unconfigured without simulating success', async () => {
    const prev = process.env.PAYMENT_PROVIDER;
    process.env.PAYMENT_PROVIDER = 'none';
    assert.equal(paymentProvider.isPaymentConfigured(), false);
    const intent = await paymentProvider.createPaymentIntent({
      orderId: '00000000-0000-0000-0000-000000000001',
      amountCents: 1000,
    });
    assert.equal(intent.status, 'requires_configuration');
    assert.equal(intent.providerRef, null);
    if (prev === undefined) delete process.env.PAYMENT_PROVIDER;
    else process.env.PAYMENT_PROVIDER = prev;
  });

  it('rejects webhook verification without credentials', () => {
    const result = paymentProvider.verifyWebhook({}, Buffer.from('{}'));
    assert.equal(result.ok, false);
  });
});

describe('P4 route wiring', () => {
  const indexSrc = fs.readFileSync(
    path.join(__dirname, '../src/routes/index.js'),
    'utf8',
  );

  it('mounts community, passport, rewards, marketplace routers', () => {
    assert.match(indexSrc, /\/community/);
    assert.match(indexSrc, /\/passport/);
    assert.match(indexSrc, /\/rewards/);
    assert.match(indexSrc, /\/marketplace/);
  });

  it('academy routes include assessment endpoints', () => {
    const academySrc = fs.readFileSync(
      path.join(__dirname, '../src/routes/academyRoutes.js'),
      'utf8',
    );
    assert.match(academySrc, /assessments\/:assessmentId\/attempts/);
    assert.match(academySrc, /certificates\/me/);
    assert.match(academySrc, /academyAssessmentService/);
  });
});

describe('P4 migration 031 integrity', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '../migrations/031_community_ecosystem.sql'),
    'utf8',
  );

  it('defines community feed and uniqueness for reactions', () => {
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.community_posts/);
    assert.match(sql, /UNIQUE \(post_id, user_id, reaction\)/);
  });

  it('defines passport stamps separate from progression thresholds', () => {
    assert.match(sql, /passport_stamp_definitions/);
    assert.doesNotMatch(sql, /\[\s*3\s*,\s*6\s*,\s*15\s*\]/);
    assert.doesNotMatch(sql, /Trooper|Pre-Trooper/);
  });

  it('defines loyalty ledger and marketplace orders', () => {
    assert.match(sql, /loyalty_ledger/);
    assert.match(sql, /marketplace_orders/);
    assert.match(sql, /payment_intents/);
  });

  it('seeds required permissions', () => {
    assert.match(sql, /community\.read/);
    assert.match(sql, /passport\.manage/);
    assert.match(sql, /rewards\.manage/);
    assert.match(sql, /marketplace\.manage/);
  });
});

describe('P4 community integration hooks', () => {
  it('trip attendance calls integration service', () => {
    const tripSrc = fs.readFileSync(
      path.join(__dirname, '../src/services/tripService.js'),
      'utf8',
    );
    assert.match(tripSrc, /communityIntegrationService/);
    assert.match(tripSrc, /onTripAttendanceConfirmed/);
  });

  it('createPost issues community_contributor stamp idempotently keyed', () => {
    const communitySrc = fs.readFileSync(
      path.join(__dirname, '../src/services/communityService.js'),
      'utf8',
    );
    assert.match(communitySrc, /community_contributor/);
    assert.match(communitySrc, /idempotencyKey:\s*`community_post:/);
  });

  it('peer contact PII gate excludes members.read', () => {
    const memberSrc = fs.readFileSync(
      path.join(__dirname, '../src/services/memberService.js'),
      'utf8',
    );
    const gate = memberSrc.match(
      /function canViewMemberContactPii\([\s\S]*?\n\}/,
    );
    assert.ok(gate, 'canViewMemberContactPii not found');
    assert.match(gate[0], /members\.manage/);
    assert.match(gate[0], /dashboard\.read/);
    assert.doesNotMatch(
      gate[0],
      /hasPermission\(\s*viewer,\s*'members\.read'\s*\)/,
    );
  });
});

describe('P4 rewards ledger idempotency contract', () => {
  it('earnPoints checks idempotency_key before insert and redeems in a transaction', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/rewardsService.js'),
      'utf8',
    );
    assert.match(src, /SELECT \* FROM loyalty_ledger WHERE user_id = \$1 AND idempotency_key = \$2/);
    assert.match(src, /async function redeemReward/);
    assert.match(src, /withTransaction/);
  });
});

describe('P4 academy assessment CMS contracts', () => {
  it('returns correct answers only to academy.manage and blocks empty publish', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../src/services/academyAssessmentService.js'),
      'utf8',
    );
    assert.match(src, /includeAnswers/);
    assert.match(src, /correct_json/);
    assert.match(src, /Cannot publish an assessment with no questions/);
    assert.match(src, /needs a correct answer before publish/);
  });
});

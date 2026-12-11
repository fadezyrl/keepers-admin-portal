const crypto = require('crypto');
const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { writeAudit } = require('./auditService');
const { createNotification } = require('./notificationService');

function scoreAnswers(questions, answers) {
  let earned = 0;
  let max = 0;
  for (const q of questions) {
    max += q.points;
    const correct = Array.isArray(q.correct_json) ? q.correct_json.map(String).sort() : [];
    const givenRaw = answers?.[q.id] ?? answers?.[String(q.id)];
    const given = Array.isArray(givenRaw)
      ? givenRaw.map(String).sort()
      : givenRaw != null
        ? [String(givenRaw)]
        : [];
    if (correct.length && JSON.stringify(correct) === JSON.stringify(given)) {
      earned += q.points;
    }
  }
  const percent = max > 0 ? Math.round((earned / max) * 100) : 0;
  return { earned, max, percent };
}

async function getAssessmentForManual(actor, manualId) {
  assertPermission(actor, 'academy.read');
  const res = await query(
    `SELECT * FROM academy_assessments WHERE manual_id = $1`,
    [manualId],
  );
  const assessment = res.rows[0];
  if (!assessment) return { assessment: null, questions: [] };
  if (!assessment.is_published && !hasPermission(actor, 'academy.manage')) {
    return { assessment: null, questions: [] };
  }
  const includeAnswers = hasPermission(actor, 'academy.manage');
  const qs = await query(
    includeAnswers
      ? `SELECT id, prompt, question_type, options_json, correct_json, points, display_order
         FROM academy_questions WHERE assessment_id = $1 ORDER BY display_order ASC`
      : `SELECT id, prompt, question_type, options_json, points, display_order
         FROM academy_questions WHERE assessment_id = $1 ORDER BY display_order ASC`,
    [assessment.id],
  );
  // Never send correct_json to members — only academy.manage (CMS)
  return {
    assessment: {
      id: assessment.id,
      manualId: assessment.manual_id,
      title: assessment.title,
      passingScore: assessment.passing_score,
      maxAttempts: assessment.max_attempts,
      isPublished: assessment.is_published,
    },
    questions: qs.rows.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      questionType: q.question_type,
      options: q.options_json,
      points: q.points,
      ...(includeAnswers
        ? { correct: Array.isArray(q.correct_json) ? q.correct_json : [] }
        : {}),
    })),
  };
}

async function upsertAssessment(actor, manualId, body = {}, req) {
  assertPermission(actor, 'academy.manage');
  const title = String(body.title || 'Manual assessment').trim();
  const passingScore = Math.min(100, Math.max(0, Number(body.passingScore) || 70));
  const maxAttempts = Math.min(50, Math.max(1, Number(body.maxAttempts) || 5));
  const res = await query(
    `INSERT INTO academy_assessments (manual_id, title, passing_score, max_attempts, is_published)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (manual_id) DO UPDATE SET
       title = EXCLUDED.title,
       passing_score = EXCLUDED.passing_score,
       max_attempts = EXCLUDED.max_attempts,
       is_published = COALESCE($5, academy_assessments.is_published),
       updated_at = NOW()
     RETURNING *`,
    [manualId, title, passingScore, maxAttempts, body.isPublished === true],
  );
  if (Array.isArray(body.questions)) {
    if (body.isPublished === true && body.questions.length === 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Cannot publish an assessment with no questions',
      );
    }
    await query(`DELETE FROM academy_questions WHERE assessment_id = $1`, [res.rows[0].id]);
    for (let i = 0; i < body.questions.length; i += 1) {
      const q = body.questions[i];
      const prompt = String(q.prompt || '').trim();
      if (!prompt) {
        throw new AppError(400, 'VALIDATION_ERROR', `Question ${i + 1} needs a prompt`);
      }
      const options = Array.isArray(q.options) ? q.options.map(String) : [];
      const correct = Array.isArray(q.correct) ? q.correct.map(String) : [];
      if (body.isPublished === true && correct.length === 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Question ${i + 1} needs a correct answer before publish`,
        );
      }
      await query(
        `INSERT INTO academy_questions (
           assessment_id, prompt, question_type, options_json, correct_json, points, display_order
         ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)`,
        [
          res.rows[0].id,
          prompt,
          q.questionType === 'multi' ? 'multi' : 'single',
          JSON.stringify(options),
          JSON.stringify(correct),
          Math.max(1, Number(q.points) || 1),
          i,
        ],
      );
    }
  }
  await writeAudit({
    actorId: actor.id,
    action: 'academy.assessment.upsert',
    entityType: 'academy_assessment',
    entityId: res.rows[0].id,
    req,
  });
  return getAssessmentForManual(
    { ...actor, permissions: [...(actor.permissions || []), 'academy.manage'] },
    manualId,
  );
}

async function submitAttempt(actor, assessmentId, body = {}, req) {
  assertPermission(actor, 'academy.read');
  const assessmentRes = await query(
    `SELECT * FROM academy_assessments WHERE id = $1 AND is_published = TRUE`,
    [assessmentId],
  );
  const assessment = assessmentRes.rows[0];
  if (!assessment) throw new AppError(404, 'NOT_FOUND', 'Assessment not found');

  const attempts = await query(
    `SELECT COUNT(*)::int AS c FROM academy_attempts WHERE assessment_id = $1 AND user_id = $2`,
    [assessmentId, actor.id],
  );
  if (attempts.rows[0].c >= assessment.max_attempts) {
    throw new AppError(409, 'MAX_ATTEMPTS', 'Maximum attempts reached');
  }

  const questions = await query(
    `SELECT * FROM academy_questions WHERE assessment_id = $1`,
    [assessmentId],
  );
  const scored = scoreAnswers(questions.rows, body.answers || {});
  const passed = scored.percent >= assessment.passing_score;

  const attempt = await withTransaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO academy_attempts (
         assessment_id, user_id, answers_json, score, passed, attempt_number
       ) VALUES ($1,$2,$3::jsonb,$4,$5,$6)
       RETURNING *`,
      [
        assessmentId,
        actor.id,
        JSON.stringify(body.answers || {}),
        scored.percent,
        passed,
        attempts.rows[0].c + 1,
      ],
    );

    if (passed) {
      const code = `KA-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      await client.query(
        `INSERT INTO academy_certificates (user_id, manual_id, assessment_id, attempt_id, certificate_code)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (user_id, manual_id) DO NOTHING`,
        [actor.id, assessment.manual_id, assessmentId, inserted.rows[0].id, code],
      );
    }
    return inserted.rows[0];
  });

  if (passed) {
    try {
      const passportService = require('./passportService');
      await passportService.tryIssueStamp(actor.id, 'academy_graduate', {
        sourceType: 'academy_certificate',
        sourceId: attempt.id,
      });
      const rewardsService = require('./rewardsService');
      await rewardsService.earnPoints(actor.id, {
        points: 25,
        sourceType: 'academy_pass',
        sourceId: attempt.id,
        idempotencyKey: `academy_pass:${attempt.id}`,
        reason: 'Passed Academy assessment',
      });
      await createNotification({
        userId: actor.id,
        type: 'academy',
        title: 'Academy certificate earned',
        body: 'You passed an Academy assessment.',
        data: { assessmentId, attemptId: attempt.id },
      });
    } catch {
      /* non-fatal */
    }
  }

  await writeAudit({
    actorId: actor.id,
    action: 'academy.attempt.submit',
    entityType: 'academy_attempt',
    entityId: attempt.id,
    metadata: { passed, score: scored.percent },
    req,
  });

  return {
    id: attempt.id,
    score: scored.percent,
    passed,
    attemptNumber: attempt.attempt_number,
    passingScore: assessment.passing_score,
  };
}

async function myCertificates(actor) {
  assertPermission(actor, 'academy.read');
  const res = await query(
    `SELECT c.*, m.title AS manual_title, m.slug AS manual_slug
     FROM academy_certificates c
     JOIN academy_manuals m ON m.id = c.manual_id
     WHERE c.user_id = $1
     ORDER BY c.issued_at DESC`,
    [actor.id],
  );
  return {
    items: res.rows.map((c) => ({
      id: c.id,
      certificateCode: c.certificate_code,
      manualTitle: c.manual_title,
      manualSlug: c.manual_slug,
      issuedAt: c.issued_at,
    })),
  };
}

module.exports = {
  scoreAnswers,
  getAssessmentForManual,
  upsertAssessment,
  submitAttempt,
  myCertificates,
};

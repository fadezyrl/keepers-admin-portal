const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { query } = require('../config/db');
const { env } = require('../config/env');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { presets: cachePresets } = require('./cacheInvalidationService');
const { hasPermission } = require('../middleware/auth');
const { MANUAL, LESSONS, LESSON_COUNT } = require('../data/academyCurriculum');

const ASSETS_ROOT = path.join(__dirname, '../../assets/academy');
const MEDIA_TTL_SEC = 60 * 60;

let bootstrapPromise = null;

/**
 * Resolve Academy media HMAC secret (P1.1).
 * Prefer ACADEMY_MEDIA_SIGNING_SECRET, then REVALIDATE_SECRET.
 * Production refuses weak/missing secrets. Non-production may use a
 * deterministic local secret so unit tests and local Academy still work.
 */
function signingSecret() {
  const dedicated = (env.academyMediaSigningSecret || '').trim();
  const revalidate = (env.revalidateSecret || '').trim();
  const secret = dedicated || revalidate;
  if (secret) return secret;

  if (env.nodeEnv === 'production') {
    throw new AppError(
      503,
      'ACADEMY_MEDIA_MISCONFIGURED',
      'Academy media signing secret is not configured',
    );
  }

  // Local/test only — never used when NODE_ENV=production
  return 'keepers-academy-local-test-secret';
}

function pageFilename(pageNumber) {
  return `page-${String(pageNumber).padStart(2, '0')}.jpg`;
}

function resolveAssetPath(relativePath) {
  const clean = String(relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!clean || clean.includes('..')) {
    throw new AppError(400, 'INVALID_ASSET', 'Invalid Academy asset path');
  }
  const absolute = path.join(ASSETS_ROOT, clean);
  if (!absolute.startsWith(ASSETS_ROOT)) {
    throw new AppError(400, 'INVALID_ASSET', 'Invalid Academy asset path');
  }
  return absolute;
}

function signMedia(relativePath, ttlSec = MEDIA_TTL_SEC) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const payload = `${relativePath}:${exp}`;
  const sig = crypto
    .createHmac('sha256', signingSecret())
    .update(payload)
    .digest('hex');
  return { exp, sig };
}

function verifyMediaSignature(relativePath, exp, sig) {
  const expires = Number(exp);
  if (!relativePath || !expires || !sig) return false;
  if (expires < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto
    .createHmac('sha256', signingSecret())
    .update(`${relativePath}:${expires}`)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(
      Buffer.from(String(sig)),
      Buffer.from(expected),
    );
  } catch {
    return false;
  }
}

function mediaUrl(relativePath) {
  const { exp, sig } = signMedia(relativePath);
  const encoded = encodeURIComponent(relativePath);
  return `/academy/media?path=${encoded}&exp=${exp}&sig=${sig}`;
}

function canManage(actor) {
  return hasPermission(actor, 'academy.manage');
}

function canRead(actor) {
  return (
    hasPermission(actor, 'academy.read') ||
    hasPermission(actor, 'academy.manage') ||
    hasPermission(actor, 'dashboard.read')
  );
}

async function bootstrapCurriculum() {
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      const existing = await query(
        `SELECT id FROM academy_manuals WHERE slug = $1 LIMIT 1`,
        [MANUAL.slug],
      );
      if (existing.rows[0]) {
        return existing.rows[0].id;
      }

      const inserted = await query(
        `INSERT INTO academy_manuals (
           slug, title, subtitle, volume_label, tagline, brand_name, publisher,
           edition_note, disclaimer, vehicle_guidance, further_learning_note,
           cover_page, welcome_page, checklist_page, pdf_filename, checklist_json,
           lesson_count, is_published, published_at, display_order
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,
           $17, TRUE, NOW(), 1
         )
         ON CONFLICT (slug) DO UPDATE SET
           title = EXCLUDED.title,
           subtitle = EXCLUDED.subtitle,
           updated_at = NOW()
         RETURNING id`,
        [
          MANUAL.slug,
          MANUAL.title,
          MANUAL.subtitle,
          MANUAL.volumeLabel,
          MANUAL.tagline,
          MANUAL.brandName,
          MANUAL.publisher,
          MANUAL.editionNote,
          MANUAL.disclaimer,
          MANUAL.vehicleGuidance,
          MANUAL.furtherLearningNote,
          MANUAL.coverPage,
          MANUAL.welcomePage,
          MANUAL.checklistPage,
          MANUAL.pdfFilename,
          JSON.stringify(MANUAL.checklist),
          LESSON_COUNT,
        ],
      );

      const manualId = inserted.rows[0].id;
      for (const lesson of LESSONS) {
        await query(
          `INSERT INTO academy_lessons (
             manual_id, lesson_number, slug, title, subtitle, page_number,
             sections_json, illustration_notes_json, discussion_prompt,
             is_published, display_order
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9, TRUE, $2
           )
           ON CONFLICT (manual_id, lesson_number) DO UPDATE SET
             title = EXCLUDED.title,
             subtitle = EXCLUDED.subtitle,
             sections_json = EXCLUDED.sections_json,
             illustration_notes_json = EXCLUDED.illustration_notes_json,
             discussion_prompt = EXCLUDED.discussion_prompt,
             updated_at = NOW()`,
          [
            manualId,
            lesson.lessonNumber,
            lesson.slug,
            lesson.title,
            lesson.subtitle,
            lesson.pageNumber,
            JSON.stringify(lesson.sections),
            JSON.stringify(lesson.illustrationNotes || []),
            lesson.discussionPrompt,
          ],
        );
      }
      return manualId;
    })().catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  return bootstrapPromise;
}

function mapManualRow(row, { includeAssets = true } = {}) {
  if (!row) return null;
  const coverRel = `pages/${pageFilename(row.cover_page || 1)}`;
  const pdfRel = row.pdf_filename;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    volumeLabel: row.volume_label,
    tagline: row.tagline,
    brandName: row.brand_name,
    publisher: row.publisher,
    editionNote: row.edition_note,
    disclaimer: row.disclaimer,
    vehicleGuidance: row.vehicle_guidance,
    furtherLearningNote: row.further_learning_note,
    coverPage: row.cover_page,
    welcomePage: row.welcome_page,
    checklistPage: row.checklist_page,
    checklist: row.checklist_json || {},
    lessonCount: row.lesson_count,
    isPublished: row.is_published,
    publishedAt: row.published_at,
    displayOrder: row.display_order,
    updatedAt: row.updated_at,
    coverImageUrl: includeAssets ? mediaUrl(coverRel) : null,
    pdfUrl: includeAssets ? mediaUrl(pdfRel) : null,
    welcomeImageUrl: includeAssets
      ? mediaUrl(`pages/${pageFilename(row.welcome_page || 2)}`)
      : null,
    checklistImageUrl:
      includeAssets && row.checklist_page
        ? mediaUrl(`pages/${pageFilename(row.checklist_page)}`)
        : null,
  };
}

function mapLessonRow(row, { includeAssets = true } = {}) {
  if (!row) return null;
  const pageRel = `pages/${pageFilename(row.page_number)}`;
  return {
    id: row.id,
    manualId: row.manual_id,
    lessonNumber: row.lesson_number,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    pageNumber: row.page_number,
    sections: row.sections_json || [],
    illustrationNotes: row.illustration_notes_json || [],
    discussionPrompt: row.discussion_prompt,
    isPublished: row.is_published,
    displayOrder: row.display_order,
    illustrationUrl: includeAssets ? mediaUrl(pageRel) : null,
    status: row.progress_status || 'not_started',
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
    lastAccessedAt: row.last_accessed_at || null,
  };
}

async function getManualRow(slug, { includeUnpublished = false } = {}) {
  await bootstrapCurriculum();
  const res = await query(
    `SELECT * FROM academy_manuals
     WHERE slug = $1
       AND ($2::boolean = TRUE OR is_published = TRUE)
     LIMIT 1`,
    [slug, includeUnpublished],
  );
  return res.rows[0] || null;
}

function summarizeProgress(lessons) {
  const total = lessons.length;
  const completed = lessons.filter((l) => l.status === 'completed').length;
  const inProgress = lessons.filter((l) => l.status === 'in_progress').length;

  const byRecentAccess = [...lessons].sort((a, b) => {
    const ta = a.lastAccessedAt ? Date.parse(a.lastAccessedAt) : 0;
    const tb = b.lastAccessedAt ? Date.parse(b.lastAccessedAt) : 0;
    return tb - ta;
  });

  const recentInProgress = byRecentAccess.find((l) => l.status === 'in_progress');
  const nextIncomplete = lessons.find((l) => l.status !== 'completed');
  const resume =
    recentInProgress || nextIncomplete || byRecentAccess[0] || lessons[0] || null;

  let overallStatus = 'not_started';
  if (completed === total && total > 0) overallStatus = 'completed';
  else if (completed > 0 || inProgress > 0) overallStatus = 'in_progress';

  return {
    totalLessons: total,
    completedLessons: completed,
    inProgressLessons: inProgress,
    percentComplete: total ? Math.round((completed / total) * 100) : 0,
    overallStatus,
    resumeLessonId: resume?.id || null,
    resumeLessonNumber: resume?.lessonNumber || null,
    resumeLessonSlug: resume?.slug || null,
  };
}

async function listManuals(actor, { includeUnpublished = false } = {}) {
  if (!canRead(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Academy access not granted');
  }
  await bootstrapCurriculum();
  const admin = includeUnpublished && canManage(actor);
  const res = await query(
    `SELECT * FROM academy_manuals
     WHERE ($1::boolean = TRUE OR is_published = TRUE)
     ORDER BY display_order, title`,
    [admin],
  );
  return res.rows.map((row) => mapManualRow(row));
}

async function getManualForMember(slug, actor) {
  if (!canRead(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Academy access not granted');
  }
  const includeUnpublished = canManage(actor);
  const manual = await getManualRow(slug, { includeUnpublished });
  if (!manual) throw new AppError(404, 'NOT_FOUND', 'Academy manual not found');

  const lessonsRes = await query(
    `SELECT l.*,
            p.status AS progress_status,
            p.started_at,
            p.completed_at,
            p.last_accessed_at
     FROM academy_lessons l
     LEFT JOIN academy_member_progress p
       ON p.lesson_id = l.id AND p.user_id = $2
     WHERE l.manual_id = $1
       AND ($3::boolean = TRUE OR l.is_published = TRUE)
     ORDER BY l.display_order, l.lesson_number`,
    [manual.id, actor.id, includeUnpublished],
  );

  const lessons = lessonsRes.rows.map((row) => mapLessonRow(row));
  const progress = summarizeProgress(lessons);

  return {
    manual: mapManualRow(manual),
    lessons,
    progress,
  };
}

async function getLessonForMember(manualSlug, lessonSlug, actor) {
  const pack = await getManualForMember(manualSlug, actor);
  const lesson = pack.lessons.find((l) => l.slug === lessonSlug);
  if (!lesson) throw new AppError(404, 'NOT_FOUND', 'Lesson not found');
  return {
    manual: pack.manual,
    lesson,
    progress: pack.progress,
    lessons: pack.lessons.map((l) => ({
      id: l.id,
      slug: l.slug,
      lessonNumber: l.lessonNumber,
      title: l.title,
      status: l.status,
    })),
  };
}

async function upsertLessonProgress(lessonId, status, actor, req) {
  if (!canRead(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Academy access not granted');
  }
  if (!['not_started', 'in_progress', 'completed'].includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid progress status');
  }

  const lessonRes = await query(
    `SELECT l.*, m.slug AS manual_slug, m.is_published AS manual_published
     FROM academy_lessons l
     JOIN academy_manuals m ON m.id = l.manual_id
     WHERE l.id = $1`,
    [lessonId],
  );
  const lesson = lessonRes.rows[0];
  if (!lesson) throw new AppError(404, 'NOT_FOUND', 'Lesson not found');
  if (
    (!lesson.is_published || !lesson.manual_published) &&
    !canManage(actor)
  ) {
    throw new AppError(404, 'NOT_FOUND', 'Lesson not found');
  }

  const now = new Date().toISOString();
  const startedAt = status === 'not_started' ? null : now;
  const completedAt = status === 'completed' ? now : null;

  const updated = await query(
    `INSERT INTO academy_member_progress (
       user_id, manual_id, lesson_id, status, started_at, completed_at, last_accessed_at
     ) VALUES ($1, $2, $3, $4,
       CASE WHEN $4 = 'not_started' THEN NULL ELSE NOW() END,
       CASE WHEN $4 = 'completed' THEN NOW() ELSE NULL END,
       NOW()
     )
     ON CONFLICT (user_id, lesson_id) DO UPDATE SET
       status = EXCLUDED.status,
       started_at = CASE
         WHEN EXCLUDED.status = 'not_started' THEN NULL
         WHEN academy_member_progress.started_at IS NULL THEN NOW()
         ELSE academy_member_progress.started_at
       END,
       completed_at = CASE
         WHEN EXCLUDED.status = 'completed' THEN NOW()
         WHEN EXCLUDED.status = 'not_started' THEN NULL
         ELSE NULL
       END,
       last_accessed_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [actor.id, lesson.manual_id, lessonId, status],
  );

  void startedAt;
  void completedAt;

  await writeAudit({
    actorId: actor.id,
    action: `academy.progress.${status}`,
    entityType: 'academy_lessons',
    entityId: lessonId,
    req,
  });

  return getManualForMember(lesson.manual_slug, actor).then((pack) => ({
    progressRow: updated.rows[0],
    manual: pack.manual,
    lessons: pack.lessons,
    progress: pack.progress,
  }));
}

async function setManualPublished(slug, isPublished, actor, req) {
  if (!canManage(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot manage Academy');
  }
  await bootstrapCurriculum();
  const updated = await query(
    `UPDATE academy_manuals SET
       is_published = $1,
       published_at = CASE WHEN $1 THEN COALESCE(published_at, NOW()) ELSE published_at END,
       updated_at = NOW(),
       updated_by = $2
     WHERE slug = $3
     RETURNING *`,
    [Boolean(isPublished), actor.id, slug],
  );
  if (!updated.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Manual not found');
  await writeAudit({
    actorId: actor.id,
    action: isPublished ? 'academy.manual.publish' : 'academy.manual.unpublish',
    entityType: 'academy_manuals',
    entityId: updated.rows[0].id,
    req,
  });
  cachePresets.academy('academy.manual.publish');
  return mapManualRow(updated.rows[0]);
}

async function setLessonPublished(lessonId, isPublished, actor, req) {
  if (!canManage(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot manage Academy');
  }
  const updated = await query(
    `UPDATE academy_lessons SET
       is_published = $1,
       updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [Boolean(isPublished), lessonId],
  );
  if (!updated.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Lesson not found');
  await writeAudit({
    actorId: actor.id,
    action: isPublished ? 'academy.lesson.publish' : 'academy.lesson.unpublish',
    entityType: 'academy_lessons',
    entityId: lessonId,
    req,
  });
  cachePresets.academy('academy.lesson.publish');
  return mapLessonRow(updated.rows[0], { includeAssets: false });
}

async function listMemberProgressAdmin(actor, { manualSlug, limit = 100, offset = 0 } = {}) {
  if (!canManage(actor) && !hasPermission(actor, 'dashboard.read')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view Academy progress');
  }
  await bootstrapCurriculum();
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  const res = await query(
    `
    WITH lesson_stats AS (
      SELECT
        mp.id AS user_id,
        mp.first_name,
        mp.last_name,
        mp.email,
        m.id AS manual_id,
        m.slug AS manual_slug,
        m.title AS manual_title,
        m.lesson_count,
        COUNT(p.id) FILTER (WHERE p.status = 'completed')::int AS completed_lessons,
        COUNT(p.id) FILTER (WHERE p.status = 'in_progress')::int AS in_progress_lessons,
        MAX(p.last_accessed_at) AS last_accessed_at,
        (
          SELECT l.lesson_number
          FROM academy_member_progress p2
          JOIN academy_lessons l ON l.id = p2.lesson_id
          WHERE p2.user_id = mp.id AND p2.manual_id = m.id
          ORDER BY p2.last_accessed_at DESC NULLS LAST
          LIMIT 1
        ) AS resume_lesson_number
      FROM member_profiles mp
      CROSS JOIN academy_manuals m
      LEFT JOIN academy_member_progress p
        ON p.user_id = mp.id AND p.manual_id = m.id
      WHERE mp.deleted_at IS NULL
        AND mp.status = 'approved'
        AND ($1::text IS NULL OR m.slug = $1)
      GROUP BY mp.id, mp.first_name, mp.last_name, mp.email, m.id, m.slug, m.title, m.lesson_count
      HAVING COUNT(p.id) > 0
    )
    SELECT *,
      CASE
        WHEN completed_lessons >= lesson_count AND lesson_count > 0 THEN 'completed'
        WHEN completed_lessons > 0 OR in_progress_lessons > 0 THEN 'in_progress'
        ELSE 'not_started'
      END AS overall_status
    FROM lesson_stats
    ORDER BY last_accessed_at DESC NULLS LAST, last_name, first_name
    LIMIT $2 OFFSET $3
    `,
    [manualSlug || null, safeLimit, safeOffset],
  );

  return {
    items: res.rows.map((row) => ({
      userId: row.user_id,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
      manualId: row.manual_id,
      manualSlug: row.manual_slug,
      manualTitle: row.manual_title,
      lessonCount: row.lesson_count,
      completedLessons: row.completed_lessons,
      inProgressLessons: row.in_progress_lessons,
      percentComplete: row.lesson_count
        ? Math.round((row.completed_lessons / row.lesson_count) * 100)
        : 0,
      overallStatus: row.overall_status,
      resumeLessonNumber: row.resume_lesson_number,
      lastAccessedAt: row.last_accessed_at,
    })),
  };
}

async function getAdminOverview(actor) {
  if (!canManage(actor) && !hasPermission(actor, 'dashboard.read')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view Academy overview');
  }
  await bootstrapCurriculum();
  const manuals = await listManuals(actor, { includeUnpublished: true });
  const stats = await query(
    `
    SELECT
      COUNT(DISTINCT p.user_id)::int AS learners,
      COUNT(*) FILTER (WHERE p.status = 'completed')::int AS completed_lesson_rows,
      COUNT(*) FILTER (WHERE p.status = 'in_progress')::int AS in_progress_lesson_rows
    FROM academy_member_progress p
    `,
  );
  return {
    manuals,
    stats: stats.rows[0] || {
      learners: 0,
      completed_lesson_rows: 0,
      in_progress_lesson_rows: 0,
    },
  };
}

function openAcademyAsset(relativePath) {
  const absolute = resolveAssetPath(relativePath);
  if (!fs.existsSync(absolute)) {
    throw new AppError(404, 'NOT_FOUND', 'Academy asset not found');
  }
  const ext = path.extname(absolute).toLowerCase();
  const contentType =
    ext === '.pdf'
      ? 'application/pdf'
      : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.png'
          ? 'image/png'
          : 'application/octet-stream';
  return {
    absolute,
    contentType,
    filename: path.basename(absolute),
    stream: fs.createReadStream(absolute),
  };
}

function openSignedAcademyAsset(relativePath, exp, sig) {
  if (!verifyMediaSignature(relativePath, exp, sig)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired Academy media link');
  }
  return openAcademyAsset(relativePath);
}

module.exports = {
  ASSETS_ROOT,
  bootstrapCurriculum,
  listManuals,
  getManualForMember,
  getLessonForMember,
  upsertLessonProgress,
  setManualPublished,
  setLessonPublished,
  listMemberProgressAdmin,
  getAdminOverview,
  openSignedAcademyAsset,
  openAcademyAsset,
  mediaUrl,
  verifyMediaSignature,
  signingSecret,
  summarizeProgress,
  mapLessonRow,
  mapManualRow,
};

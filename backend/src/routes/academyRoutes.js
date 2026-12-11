const express = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const academyService = require('../services/academyService');
const academyAssessmentService = require('../services/academyAssessmentService');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');

const router = express.Router();

/** Signed media (PDF / page images). Signature is short-lived HMAC. */
router.get(
  '/media',
  asyncHandler(async (req, res) => {
    const relativePath = String(req.query.path || '');
    const asset = academyService.openSignedAcademyAsset(
      relativePath,
      req.query.exp,
      req.query.sig,
    );
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${asset.filename}"`,
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    asset.stream.pipe(res);
  }),
);

router.use(authenticate, requireApprovedMember);

router.get(
  '/manuals',
  asyncHandler(async (req, res) => {
    const includeUnpublished =
      req.query.includeUnpublished === 'true' &&
      (req.user.permissions || []).includes('academy.manage');
    const data = await academyService.listManuals(req.user, {
      includeUnpublished,
    });
    return ok(res, { items: data });
  }),
);

router.get(
  '/manuals/:slug',
  asyncHandler(async (req, res) => {
    const data = await academyService.getManualForMember(
      req.params.slug,
      req.user,
    );
    return ok(res, data);
  }),
);

router.get(
  '/manuals/:slug/lessons/:lessonSlug',
  asyncHandler(async (req, res) => {
    const data = await academyService.getLessonForMember(
      req.params.slug,
      req.params.lessonSlug,
      req.user,
    );
    return ok(res, data);
  }),
);

router.post(
  '/lessons/:lessonId/progress',
  asyncHandler(async (req, res) => {
    const status = req.body?.status;
    const data = await academyService.upsertLessonProgress(
      req.params.lessonId,
      status,
      req.user,
      req,
    );
    return ok(res, data, 'Progress saved');
  }),
);

router.get(
  '/admin/overview',
  requirePermission('academy.manage', 'dashboard.read'),
  asyncHandler(async (req, res) => {
    const data = await academyService.getAdminOverview(req.user);
    return ok(res, data);
  }),
);

router.get(
  '/admin/progress',
  requirePermission('academy.manage', 'dashboard.read'),
  asyncHandler(async (req, res) => {
    const data = await academyService.listMemberProgressAdmin(req.user, {
      manualSlug: req.query.manualSlug || undefined,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return ok(res, data);
  }),
);

router.post(
  '/admin/manuals/:slug/publish',
  requirePermission('academy.manage'),
  asyncHandler(async (req, res) => {
    const isPublished = req.body?.isPublished !== false;
    const data = await academyService.setManualPublished(
      req.params.slug,
      isPublished,
      req.user,
      req,
    );
    return ok(res, data, isPublished ? 'Manual published' : 'Manual unpublished');
  }),
);

router.post(
  '/admin/lessons/:lessonId/publish',
  requirePermission('academy.manage'),
  asyncHandler(async (req, res) => {
    const isPublished = req.body?.isPublished !== false;
    const data = await academyService.setLessonPublished(
      req.params.lessonId,
      isPublished,
      req.user,
      req,
    );
    return ok(
      res,
      data,
      isPublished ? 'Lesson published' : 'Lesson unpublished',
    );
  }),
);

router.get(
  '/manuals/:manualId/assessment',
  requirePermission('academy.read', 'academy.manage'),
  asyncHandler(async (req, res) => {
    const data = await academyAssessmentService.getAssessmentForManual(
      req.user,
      req.params.manualId,
    );
    return ok(res, data);
  }),
);

router.put(
  '/admin/manuals/:manualId/assessment',
  requirePermission('academy.manage'),
  asyncHandler(async (req, res) => {
    const data = await academyAssessmentService.upsertAssessment(
      req.user,
      req.params.manualId,
      req.body || {},
      req,
    );
    return ok(res, data, 'Assessment saved');
  }),
);

router.post(
  '/assessments/:assessmentId/attempts',
  requirePermission('academy.read', 'academy.manage'),
  asyncHandler(async (req, res) => {
    const data = await academyAssessmentService.submitAttempt(
      req.user,
      req.params.assessmentId,
      req.body || {},
      req,
    );
    return created(res, data, 'Attempt recorded');
  }),
);

router.get(
  '/certificates/me',
  requirePermission('academy.read', 'academy.manage'),
  asyncHandler(async (req, res) => {
    const data = await academyAssessmentService.myCertificates(req.user);
    return ok(res, data);
  }),
);

module.exports = router;

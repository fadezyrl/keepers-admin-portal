const express = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');
const passportService = require('../services/passportService');

const router = express.Router();

router.get(
  '/public/:token',
  asyncHandler(async (req, res) => {
    const data = await passportService.getPublicPassportByToken(req.params.token);
    return ok(res, data);
  }),
);

router.use(authenticate, requireApprovedMember);

router.get(
  '/me',
  requirePermission('passport.read'),
  asyncHandler(async (req, res) => {
    const data = await passportService.getPassport(req.user, req.user.id);
    return ok(res, data);
  }),
);

router.get(
  '/members/:userId',
  requirePermission('passport.read'),
  asyncHandler(async (req, res) => {
    const data = await passportService.getPassport(req.user, req.params.userId);
    return ok(res, data);
  }),
);

router.get(
  '/stamps/definitions',
  requirePermission('passport.read'),
  asyncHandler(async (req, res) => {
    const data = await passportService.listStampDefinitions(req.user);
    return ok(res, data);
  }),
);

router.post(
  '/privacy',
  requirePermission('passport.read'),
  asyncHandler(async (req, res) => {
    const data = await passportService.setPassportPrivacy(req.user, req.body || {});
    return ok(res, data, 'Passport privacy updated');
  }),
);

router.post(
  '/stamps/issue',
  requirePermission('passport.manage'),
  asyncHandler(async (req, res) => {
    const data = await passportService.adminIssueStamp(req.user, req.body || {}, req);
    return created(res, data, 'Stamp issued');
  }),
);

module.exports = router;

const express = require('express');
const rateLimit = require('express-rate-limit');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');
const communityService = require('../services/communityService');

const router = express.Router();
const postLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(authenticate, requireApprovedMember);

router.get(
  '/feed',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.listFeed(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/posts',
  requirePermission('community.post'),
  postLimit,
  asyncHandler(async (req, res) => {
    const data = await communityService.createPost(req.user, req.body || {}, req);
    return created(res, data, 'Post created');
  }),
);

router.get(
  '/posts/:id',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.getPost(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.patch(
  '/posts/:id',
  requirePermission('community.post'),
  asyncHandler(async (req, res) => {
    const data = await communityService.updatePost(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Post updated');
  }),
);

router.delete(
  '/posts/:id',
  requirePermission('community.post'),
  asyncHandler(async (req, res) => {
    const data = await communityService.deletePost(req.user, req.params.id, req);
    return ok(res, data, 'Post deleted');
  }),
);

router.post(
  '/posts/:id/reactions',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.toggleReaction(
      req.user,
      req.params.id,
      (req.body || {}).reaction || 'like',
    );
    return ok(res, data);
  }),
);

router.get(
  '/posts/:id/comments',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.listComments(req.user, req.params.id, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/posts/:id/comments',
  requirePermission('community.post'),
  asyncHandler(async (req, res) => {
    const data = await communityService.addComment(req.user, req.params.id, req.body || {});
    return created(res, data, 'Comment added');
  }),
);

router.delete(
  '/comments/:id',
  requirePermission('community.post'),
  asyncHandler(async (req, res) => {
    const data = await communityService.deleteComment(req.user, req.params.id);
    return ok(res, data, 'Comment deleted');
  }),
);

router.post(
  '/posts/:id/bookmark',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.toggleBookmark(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/follow/:userId',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.follow(req.user, req.params.userId);
    return ok(res, data, 'Following');
  }),
);

router.delete(
  '/follow/:userId',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.unfollow(req.user, req.params.userId);
    return ok(res, data, 'Unfollowed');
  }),
);

router.get(
  '/followers/:userId',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.listFollowers(req.user, req.params.userId, req.query);
    return ok(res, data);
  }),
);

router.get(
  '/following/:userId',
  requirePermission('community.read'),
  asyncHandler(async (req, res) => {
    const data = await communityService.listFollowing(req.user, req.params.userId, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/share/trip/:tripId',
  requirePermission('community.post'),
  postLimit,
  asyncHandler(async (req, res) => {
    const communityIntegration = require('../services/communityIntegrationService');
    const data = await communityIntegration.shareTripToFeed(
      req.user,
      req.params.tripId,
      (req.body || {}).body || '',
    );
    return created(res, data, data.alreadyShared ? 'Already shared' : 'Trip shared');
  }),
);

router.post(
  '/reports',
  requirePermission('community.read'),
  postLimit,
  asyncHandler(async (req, res) => {
    const data = await communityService.createReport(req.user, req.body || {}, req);
    return created(res, data, 'Report submitted');
  }),
);

router.get(
  '/reports',
  requirePermission('community.moderate'),
  asyncHandler(async (req, res) => {
    const data = await communityService.listReports(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/reports/:id/review',
  requirePermission('community.moderate'),
  asyncHandler(async (req, res) => {
    const data = await communityService.reviewReport(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Report reviewed');
  }),
);

module.exports = router;

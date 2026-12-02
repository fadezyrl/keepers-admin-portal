const express = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const reviewService = require('../services/reviewService');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');

const router = express.Router();

router.use(authenticate, requireApprovedMember);

router.get(
  '/admin/trip',
  requirePermission('reviews.moderate', 'dashboard.read'),
  asyncHandler(async (req, res) => {
    const data = await reviewService.listAdminTripReviews({
      status: req.query.status || 'all',
      tripId: req.query.tripId || null,
      page: Number(req.query.page || 1),
      limit: Number(req.query.limit || 30),
    });
    return ok(res, data);
  }),
);

router.get(
  '/admin/marshall',
  requirePermission('reviews.moderate', 'dashboard.read'),
  asyncHandler(async (req, res) => {
    const data = await reviewService.listAdminMarshallReviews({
      status: req.query.status || 'all',
      tripId: req.query.tripId || null,
      marshallId: req.query.marshallId || null,
      page: Number(req.query.page || 1),
      limit: Number(req.query.limit || 30),
    });
    return ok(res, data);
  }),
);

router.post(
  '/admin/trip/:id/moderate',
  requirePermission('reviews.moderate'),
  asyncHandler(async (req, res) => {
    const data = await reviewService.moderateTripReview(
      req.params.id,
      req.body,
      req.user,
      req,
    );
    return ok(res, data, 'Trip review updated');
  }),
);

router.post(
  '/admin/marshall/:id/moderate',
  requirePermission('reviews.moderate'),
  asyncHandler(async (req, res) => {
    const data = await reviewService.moderateMarshallReview(
      req.params.id,
      req.body,
      req.user,
      req,
    );
    return ok(res, data, 'Marshall review updated');
  }),
);

router.get(
  '/admin/trip/:id/history',
  requirePermission('reviews.moderate'),
  asyncHandler(async (req, res) => {
    const data = await reviewService.getTripReviewHistory(req.params.id, req.user);
    return ok(res, data);
  }),
);

router.get(
  '/admin/marshall/:id/history',
  requirePermission('reviews.moderate'),
  asyncHandler(async (req, res) => {
    const data = await reviewService.getMarshallReviewHistory(
      req.params.id,
      req.user,
    );
    return ok(res, data);
  }),
);

router.get(
  '/marshall/:memberId',
  asyncHandler(async (req, res) => {
    const data = await reviewService.getMarshallPublicReviews(
      req.params.memberId,
      req.user,
      {
        page: Number(req.query.page || 1),
        limit: Number(req.query.limit || 20),
      },
    );
    return ok(res, data);
  }),
);

module.exports = router;

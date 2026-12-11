const express = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');
const rewardsService = require('../services/rewardsService');

const router = express.Router();
router.use(authenticate, requireApprovedMember);

router.get(
  '/ledger',
  requirePermission('rewards.read'),
  asyncHandler(async (req, res) => {
    const data = await rewardsService.getMyLedger(req.user, req.query);
    return ok(res, data);
  }),
);

router.get(
  '/catalog',
  requirePermission('rewards.read'),
  asyncHandler(async (req, res) => {
    const data = await rewardsService.listRewards(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/catalog',
  requirePermission('rewards.manage'),
  asyncHandler(async (req, res) => {
    const data = await rewardsService.createReward(req.user, req.body || {}, req);
    return created(res, data, 'Reward created');
  }),
);

router.post(
  '/redeem/:rewardId',
  requirePermission('rewards.read'),
  asyncHandler(async (req, res) => {
    const data = await rewardsService.redeemReward(req.user, req.params.rewardId, req);
    return created(res, data, 'Redemption requested');
  }),
);

router.get(
  '/redemptions',
  asyncHandler(async (req, res) => {
    const data = await rewardsService.listRedemptions(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/redemptions/:id/status',
  requirePermission('rewards.manage'),
  asyncHandler(async (req, res) => {
    const data = await rewardsService.updateRedemption(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Redemption updated');
  }),
);

router.post(
  '/adjust',
  requirePermission('rewards.manage'),
  asyncHandler(async (req, res) => {
    const data = await rewardsService.adminAdjustPoints(req.user, req.body || {}, req);
    return ok(res, data, 'Points adjusted');
  }),
);

module.exports = router;

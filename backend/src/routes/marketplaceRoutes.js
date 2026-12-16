const express = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');
const marketplaceService = require('../services/marketplaceService');

const router = express.Router();
router.use(authenticate, requireApprovedMember);

router.get(
  '/categories',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.listCategories(req.user);
    return ok(res, data);
  }),
);

router.get(
  '/listings',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.listListings(req.user, req.query);
    return ok(res, data);
  }),
);

router.get(
  '/listings/mine',
  requirePermission('marketplace.sell'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.listMyListings(req.user, req.query);
    return ok(res, data);
  }),
);

router.get(
  '/listings/:id',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.getListing(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/listings',
  requirePermission('marketplace.sell'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.createListing(req.user, req.body || {}, req);
    return created(res, data, 'Listing created');
  }),
);

router.patch(
  '/listings/:id',
  requirePermission('marketplace.sell'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.updateMyListing(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Listing updated');
  }),
);

router.post(
  '/listings/:id/moderate',
  requirePermission('marketplace.manage'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.moderateListing(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Listing updated');
  }),
);

router.get(
  '/cart',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.getCart(req.user);
    return ok(res, data);
  }),
);

router.post(
  '/cart',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.upsertCartItem(req.user, req.body || {});
    return ok(res, data, 'Cart updated');
  }),
);

router.delete(
  '/cart/:listingId',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.removeCartItem(req.user, req.params.listingId);
    return ok(res, data, 'Item removed');
  }),
);

router.post(
  '/orders',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.createOrder(req.user, req);
    return created(res, data, 'Order created');
  }),
);

router.get(
  '/orders',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.listOrders(req.user);
    return ok(res, data);
  }),
);

router.get(
  '/orders/:id',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.getOrder(req.user, req.params.id);
    return ok(res, data);
  }),
);

module.exports = router;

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

// NOTE: static paths (/favorites, /listings/favorites, /listings/mine) must stay
// registered BEFORE '/listings/:id'.
const favouritesHandler = asyncHandler(async (req, res) => {
  const data = await marketplaceService.listFavourites(req.user, req.query);
  return ok(res, data);
});

router.get('/favorites', requirePermission('marketplace.read'), favouritesHandler);
router.get('/listings/favorites', requirePermission('marketplace.read'), favouritesHandler);

router.get(
  '/listings/:id',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.getListing(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.get(
  '/listings/:id/similar',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.listSimilarListings(req.user, req.params.id, {
      limit: req.query.limit,
    });
    return ok(res, data);
  }),
);

router.get(
  '/listings/:id/contact',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.getListingContact(req.user, req.params.id);
    return ok(res, data);
  }),
);

// Toggle by default; send { "favorited": true|false } to set explicitly.
router.post(
  '/listings/:id/favorite',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const desired = typeof body.favorited === 'boolean' ? body.favorited : undefined;
    const data = await marketplaceService.toggleFavourite(req.user, req.params.id, desired);
    return ok(res, data);
  }),
);

router.delete(
  '/listings/:id/favorite',
  requirePermission('marketplace.read'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.toggleFavourite(req.user, req.params.id, false);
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

router.delete(
  '/listings/:id',
  requirePermission('marketplace.sell'),
  asyncHandler(async (req, res) => {
    const data = await marketplaceService.softDeleteMyListing(req.user, req.params.id, req);
    return ok(res, data, 'Listing deleted');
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

const express = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const vehicleService = require('../services/vehicleService');
const {
  authenticate,
  requireApprovedMember,
} = require('../middleware/auth');

const router = express.Router();

router.use(authenticate, requireApprovedMember);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const data = await vehicleService.listMyVehicles(req.user.id);
    return ok(res, data);
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = await vehicleService.createVehicle(req.user.id, req.body || {}, req);
    return created(res, data, 'Vehicle added');
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = await vehicleService.updateVehicle(
      req.user.id,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Vehicle updated');
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = await vehicleService.deleteVehicle(req.user.id, req.params.id, req);
    return ok(res, data, 'Vehicle removed');
  }),
);

module.exports = router;

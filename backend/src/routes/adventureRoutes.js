const express = require('express');
const rateLimit = require('express-rate-limit');
const { asyncHandler } = require('../utils/asyncHandler');
const { ok, created } = require('../utils/response');
const {
  authenticate,
  requireApprovedMember,
  requirePermission,
} = require('../middleware/auth');
const adventureRouteService = require('../services/adventureRouteService');
const gpsRecordingService = require('../services/gpsRecordingService');
const scoutingService = require('../services/scoutingService');
const offlinePackService = require('../services/offlinePackService');
const convoyLiveService = require('../services/convoyLiveService');
const radarService = require('../services/radarService');
const recoveryAssistService = require('../services/recoveryAssistService');

const router = express.Router();

const locationIngestLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many location updates' },
  },
});

const gpsAppendLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(authenticate, requireApprovedMember);

// ---------------------------------------------------------------------------
// Explorer routes
// ---------------------------------------------------------------------------
router.get(
  '/routes',
  requirePermission('adventure.routes.read'),
  asyncHandler(async (req, res) => {
    const data = await adventureRouteService.listRoutes(req.user, req.query);
    return ok(res, data);
  }),
);

router.get(
  '/routes/:id',
  requirePermission('adventure.routes.read'),
  asyncHandler(async (req, res) => {
    const data = await adventureRouteService.getRoute(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/routes',
  requirePermission('adventure.routes.manage'),
  asyncHandler(async (req, res) => {
    const data = await adventureRouteService.createRoute(req.user, req.body || {}, req);
    return created(res, data, 'Route created');
  }),
);

router.patch(
  '/routes/:id',
  requirePermission('adventure.routes.manage'),
  asyncHandler(async (req, res) => {
    const data = await adventureRouteService.updateRoute(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Route updated');
  }),
);

router.delete(
  '/routes/:id',
  requirePermission('adventure.routes.manage'),
  asyncHandler(async (req, res) => {
    const data = await adventureRouteService.softDeleteRoute(req.user, req.params.id, req);
    return ok(res, data, 'Route deleted');
  }),
);

// ---------------------------------------------------------------------------
// GPS recordings
// ---------------------------------------------------------------------------
router.get(
  '/gps/recordings',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.listMyRecordings(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/gps/recordings',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.startRecording(req.user, req.body || {}, req);
    return created(res, data, 'Recording started');
  }),
);

router.get(
  '/gps/recordings/:id',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.getMyRecording(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/gps/recordings/:id/samples',
  requirePermission('adventure.gps.record'),
  gpsAppendLimit,
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.appendSamples(
      req.user,
      req.params.id,
      req.body || {},
    );
    return ok(res, data, 'Samples accepted');
  }),
);

router.post(
  '/gps/recordings/:id/pause',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.setRecordingStatus(
      req.user,
      req.params.id,
      'paused',
    );
    return ok(res, data, 'Recording paused');
  }),
);

router.post(
  '/gps/recordings/:id/resume',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.setRecordingStatus(
      req.user,
      req.params.id,
      'recording',
    );
    return ok(res, data, 'Recording resumed');
  }),
);

router.post(
  '/gps/recordings/:id/finalize',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.finalizeRecording(
      req.user,
      req.params.id,
      req.body || {},
    );
    return ok(res, data, 'Recording saved');
  }),
);

router.post(
  '/gps/recordings/:id/discard',
  requirePermission('adventure.gps.record'),
  asyncHandler(async (req, res) => {
    const data = await gpsRecordingService.discardRecording(req.user, req.params.id);
    return ok(res, data, 'Recording discarded');
  }),
);

// ---------------------------------------------------------------------------
// Scouting
// ---------------------------------------------------------------------------
router.get(
  '/scouting',
  asyncHandler(async (req, res) => {
    const data = await scoutingService.listReports(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/scouting',
  requirePermission('adventure.scout.submit'),
  asyncHandler(async (req, res) => {
    const data = await scoutingService.submitReport(req.user, req.body || {}, req);
    return created(res, data, 'Scouting report submitted');
  }),
);

router.get(
  '/scouting/:id',
  asyncHandler(async (req, res) => {
    const data = await scoutingService.getReport(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/scouting/:id/review',
  requirePermission('adventure.scout.review'),
  asyncHandler(async (req, res) => {
    const data = await scoutingService.reviewReport(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Report reviewed');
  }),
);

// ---------------------------------------------------------------------------
// Offline packs
// ---------------------------------------------------------------------------
router.get(
  '/packs',
  requirePermission('adventure.packs.read'),
  asyncHandler(async (req, res) => {
    const data = await offlinePackService.listPacks(req.user, req.query);
    return ok(res, data);
  }),
);

router.get(
  '/packs/:id',
  requirePermission('adventure.packs.read'),
  asyncHandler(async (req, res) => {
    const data = await offlinePackService.getPack(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.get(
  '/packs/:id/download',
  requirePermission('adventure.packs.read'),
  asyncHandler(async (req, res) => {
    const data = await offlinePackService.downloadPack(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/packs',
  requirePermission('adventure.packs.manage'),
  asyncHandler(async (req, res) => {
    const data = await offlinePackService.createPack(req.user, req.body || {}, req);
    return created(res, data, 'Pack created');
  }),
);

router.patch(
  '/packs/:id',
  requirePermission('adventure.packs.manage'),
  asyncHandler(async (req, res) => {
    const data = await offlinePackService.updatePack(
      req.user,
      req.params.id,
      req.body || {},
      req,
    );
    return ok(res, data, 'Pack updated');
  }),
);

// ---------------------------------------------------------------------------
// Live convoy
// ---------------------------------------------------------------------------
router.get(
  '/convoy/sessions/active',
  requirePermission('adventure.convoy.manage'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.listActiveSessions(req.user);
    return ok(res, data);
  }),
);

router.get(
  '/convoy/trips/:tripId',
  requirePermission('adventure.convoy.live'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.getActiveSessionForTrip(
      req.user,
      req.params.tripId,
    );
    return ok(res, data);
  }),
);

router.post(
  '/convoy/trips/:tripId/start',
  requirePermission('adventure.convoy.manage'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.startSession(
      req.user,
      req.params.tripId,
      req,
    );
    return created(res, data, 'Live convoy started');
  }),
);

router.get(
  '/convoy/sessions/:id',
  requirePermission('adventure.convoy.live'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.getSessionSnapshot(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/convoy/sessions/:id/join',
  requirePermission('adventure.convoy.live'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.joinSession(req.user, req.params.id);
    return ok(res, data, 'Joined convoy');
  }),
);

router.post(
  '/convoy/sessions/:id/leave',
  requirePermission('adventure.convoy.live'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.leaveSession(req.user, req.params.id);
    return ok(res, data, 'Left convoy');
  }),
);

router.post(
  '/convoy/sessions/:id/sharing',
  requirePermission('adventure.convoy.live'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.setLocationSharing(
      req.user,
      req.params.id,
      !!(req.body || {}).enabled,
    );
    return ok(res, data, 'Sharing preference updated');
  }),
);

router.post(
  '/convoy/sessions/:id/location',
  requirePermission('adventure.convoy.live'),
  locationIngestLimit,
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.updateLocation(
      req.user,
      req.params.id,
      req.body || {},
    );
    return ok(res, data, 'Location updated');
  }),
);

router.post(
  '/convoy/sessions/:id/end',
  requirePermission('adventure.convoy.manage'),
  asyncHandler(async (req, res) => {
    const data = await convoyLiveService.endSession(req.user, req.params.id, req);
    return ok(res, data, 'Live convoy ended');
  }),
);

// ---------------------------------------------------------------------------
// Radar
// ---------------------------------------------------------------------------
router.get(
  '/radar',
  requirePermission('adventure.radar.read'),
  asyncHandler(async (req, res) => {
    const data = await radarService.getRadar(req.user, req.query);
    return ok(res, data);
  }),
);

// ---------------------------------------------------------------------------
// Recovery assist
// ---------------------------------------------------------------------------
router.get(
  '/recovery',
  asyncHandler(async (req, res) => {
    const data = await recoveryAssistService.listRequests(req.user, req.query);
    return ok(res, data);
  }),
);

router.post(
  '/recovery',
  requirePermission('adventure.recovery.request'),
  asyncHandler(async (req, res) => {
    const data = await recoveryAssistService.createRequest(
      req.user,
      req.body || {},
      req,
    );
    return created(res, data, 'Recovery request created');
  }),
);

router.get(
  '/recovery/:id',
  asyncHandler(async (req, res) => {
    const data = await recoveryAssistService.getRequest(req.user, req.params.id);
    return ok(res, data);
  }),
);

router.post(
  '/recovery/:id/cancel',
  requirePermission('adventure.recovery.request'),
  asyncHandler(async (req, res) => {
    const data = await recoveryAssistService.cancelOwnRequest(
      req.user,
      req.params.id,
      req,
    );
    return ok(res, data, 'Request cancelled');
  }),
);

router.post(
  '/recovery/:id/status',
  requirePermission('adventure.recovery.manage'),
  asyncHandler(async (req, res) => {
    const status = (req.body || {}).status;
    const data = await recoveryAssistService.transition(
      req.user,
      req.params.id,
      status,
      req.body || {},
      req,
    );
    return ok(res, data, 'Status updated');
  }),
);

module.exports = router;

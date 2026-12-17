const express = require('express');
const authRoutes = require('./authRoutes');
const memberRoutes = require('./memberRoutes');
const tripRoutes = require('./tripRoutes');
const ratingRoutes = require('./ratingRoutes');
const reviewRoutes = require('./reviewRoutes');
const contentRoutes = require('./contentRoutes');
const dashboardRoutes = require('./dashboardRoutes');
const eventRoutes = require('./eventRoutes');
const chatRoutes = require('./chatRoutes');
const progressionRoutes = require('./progressionRoutes');
const academyRoutes = require('./academyRoutes');
const vehicleRoutes = require('./vehicleRoutes');
const adventureRoutes = require('./adventureRoutes');
const communityRoutes = require('./communityRoutes');
const passportRoutes = require('./passportRoutes');
const rewardsRoutes = require('./rewardsRoutes');
const marketplaceRoutes = require('./marketplaceRoutes');
const publicRoutes = require('./publicRoutes');
const {
  isFirebaseReady,
  getFirebaseInitError,
} = require('../config/firebase');
const { isAcademyMediaSigningConfigured } = require('../config/env');
const {
  isTransactionalEmailConfigured,
  getConfiguredEmailProviderName,
} = require('../email/providers');

const router = express.Router();

router.get('/health', (_req, res) => {
  res.json({
    success: true,
    data: {
      service: 'keepers-api',
      status: 'ok',
      time: new Date().toISOString(),
      // Booleans/messages only — never expose service-account material or secret values.
      firebaseReady: isFirebaseReady(),
      firebaseError: getFirebaseInitError() || null,
      academyMediaSigningConfigured: isAcademyMediaSigningConfigured(),
      emailConfigured: isTransactionalEmailConfigured(),
      emailProvider: getConfiguredEmailProviderName(),
    },
  });
});

router.use('/public', publicRoutes);
router.use('/auth', authRoutes);
router.use('/members', memberRoutes);
router.use('/vehicles', vehicleRoutes);
router.use('/trips', tripRoutes);
router.use('/ratings', ratingRoutes);
router.use('/reviews', reviewRoutes);
router.use('/content', contentRoutes);
router.use('/events', eventRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/chat', chatRoutes);
router.use('/progression', progressionRoutes);
router.use('/academy', academyRoutes);
router.use('/adventure', adventureRoutes);
router.use('/community', communityRoutes);
router.use('/passport', passportRoutes);
router.use('/rewards', rewardsRoutes);
router.use('/marketplace', marketplaceRoutes);

module.exports = router;

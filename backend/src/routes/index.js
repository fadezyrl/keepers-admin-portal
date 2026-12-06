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
const {
  isFirebaseReady,
  getFirebaseInitError,
} = require('../config/firebase');

const router = express.Router();

router.get('/health', (_req, res) => {
  res.json({
    success: true,
    data: {
      service: 'keepers-api',
      status: 'ok',
      time: new Date().toISOString(),
      // Booleans/messages only — never expose service-account material.
      firebaseReady: isFirebaseReady(),
      firebaseError: getFirebaseInitError() || null,
    },
  });
});

router.use('/auth', authRoutes);
router.use('/members', memberRoutes);
router.use('/trips', tripRoutes);
router.use('/ratings', ratingRoutes);
router.use('/reviews', reviewRoutes);
router.use('/content', contentRoutes);
router.use('/events', eventRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/chat', chatRoutes);
router.use('/progression', progressionRoutes);
router.use('/academy', academyRoutes);

module.exports = router;

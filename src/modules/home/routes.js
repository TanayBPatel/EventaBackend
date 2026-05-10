import express from 'express';
import { optionalAuth, authenticate } from '../../middleware/auth.js';
import * as homeController from './controller.js';

const router = express.Router();

// Personalized recommendations (requires auth)
router.get('/personalized', authenticate, homeController.getPersonalized);

// Trending events
router.get('/trending', optionalAuth, homeController.getTrending);

// Nearby events
router.get('/nearby', optionalAuth, homeController.getNearby);

// Events by category
router.get('/categories/:slug', optionalAuth, homeController.getByCategory);

// Research Pillar 4: Track micro-interactions for intent ranking
router.post('/track-interaction', optionalAuth, homeController.trackInteraction);

export default router;

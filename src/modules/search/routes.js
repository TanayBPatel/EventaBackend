import express from 'express';
import { query } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { optionalAuth } from '../../middleware/auth.js';
import * as searchController from './controller.js';

const router = express.Router();

// Search events
router.get(
  '/events',
  optionalAuth,
  [
    query('q').optional().trim(),
    query('city').optional().trim(),
    query('category').optional().trim(),
    query('limit').optional().isInt({ min: 1, max: 100 }),
    validate,
  ],
  searchController.searchEvents
);

// Autocomplete suggestions
router.get(
  '/suggestions',
  [
    query('q').trim().notEmpty(),
    validate,
  ],
  searchController.getSuggestions
);

export default router;

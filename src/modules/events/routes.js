import express from 'express';
import { body, param, query } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import * as eventsController from './controller.js';

const router = express.Router();

// Public routes
router.get('/', eventsController.getAllEvents);
router.get('/search', eventsController.searchEvents);
router.get('/:id', [param('id').isUUID(), validate], eventsController.getEventById);
router.get('/:id/seats', [param('id').isUUID(), validate], eventsController.getEventSeats);

// Protected routes - Organizer/Admin
router.post(
  '/',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [
    body('title').trim().notEmpty(),
    body('description').trim().notEmpty(),
    body('category').trim().notEmpty().withMessage('Category is required'),
    body('venue').trim().notEmpty(),
    body('city').trim().notEmpty().withMessage('City is required'),
    body('startDate').isISO8601(),
    body('endDate').isISO8601(),
    body('totalSeats').isInt({ min: 1 }),
    body('seatCategories').isArray({ min: 1 }),
    body('status').optional().isIn(['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED']),
    validate,
  ],
  eventsController.createEvent
);

router.put(
  '/:id',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [
    param('id').isUUID(),
    body('title').optional().trim().notEmpty(),
    body('description').optional().trim(),
    body('venue').optional().trim().notEmpty(),
    body('city').optional().trim().notEmpty(),
    body('category').optional().trim().notEmpty(),
    body('startDate').optional().isISO8601(),
    body('endDate').optional().isISO8601(),
    body('status').optional().isIn(['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED']),
    validate,
  ],
  eventsController.updateEvent
);

router.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  [param('id').isUUID(), validate],
  eventsController.deleteEvent
);

// Seat activity from the seat picker (a seat view); feeds the live PCCD engine
router.post(
  '/:id/seat-activity',
  authenticate,
  [param('id').isUUID(), body('seatId').isUUID(), validate],
  eventsController.recordSeatActivity
);

// Live PCCD evidence for an event (organiser / admin)
router.get(
  '/:id/pccd-live',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [param('id').isUUID(), validate],
  eventsController.getLivePccd
);

router.get(
  '/my/organized',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  eventsController.getMyEvents
);

router.get(
  '/my/stats',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  eventsController.getOrganizerStats
);

export default router;

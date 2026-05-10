import express from 'express';
import { body, param } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { authenticate } from '../../middleware/auth.js';
import * as bookingsController from './controller.js';
import { handleWebhook } from './webhookHandler.js';

const router = express.Router();
// This route must be PUBLIC
router.post('/webhook', express.raw({type: 'application/json'}), handleWebhook);

// Dev only route to simulate webhook
router.post('/:id/simulate-webhook', authenticate, bookingsController.simulateWebhook);

// Reserve seats (soft lock)
router.post(
  '/reserve',
  authenticate,
  [
    body('eventId').isUUID(),
    body('seatIds').isArray({ min: 1 }),
    body('seatIds.*').isUUID(),
    validate,
  ],
  bookingsController.reserveSeats
);

// Confirm booking (after payment)
router.post(
  '/confirm',
  authenticate,
  [
    body('bookingId').isUUID(),
    body('paymentId').notEmpty(),
    validate,
  ],
  bookingsController.confirmBooking
);

// Check status (Pollable)
router.get(
  '/:id/status',
  [param('id').isUUID(), validate],
  bookingsController.checkBookingStatus
);

// Get booking by ID
router.get(
  '/:id',
  authenticate,
  [param('id').isUUID(), validate],
  bookingsController.getBooking
);

// List my bookings
router.get('/', authenticate, bookingsController.getMyBookings);

// Cancel booking
router.delete(
  '/:id/cancel',
  authenticate,
  [param('id').isUUID(), validate],
  bookingsController.cancelBooking
);

// Extend reservation timer
router.post(
  '/:id/extend',
  authenticate,
  [param('id').isUUID(), validate],
  bookingsController.extendReservation
);

export default router;

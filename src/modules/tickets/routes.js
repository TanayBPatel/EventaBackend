import express from 'express';
import { authenticate } from '../../middleware/auth.js';
import * as ticketsController from './controller.js';
import { param } from 'express-validator';
import { validate } from '../../middleware/validator.js';

const router = express.Router();

// Get ticket by ID
router.get(
  '/:id',
  authenticate,
  [param('id').isUUID(), validate],
  ticketsController.getTicket
);

// List my tickets
router.get('/', authenticate, ticketsController.getMyTickets);

// Get QR code
router.get(
  '/:id/qr',
  authenticate,
  [param('id').isUUID(), validate],
  ticketsController.getTicketQR
);

// Get time-sliced QR TOTP
router.get(
  '/:id/qr-time-sliced',
  authenticate,
  [param('id').isUUID(), validate],
  ticketsController.getTicketTimeSlicedQR
);

// Download ticket (mock)
router.get(
  '/:id/download',
  authenticate,
  [param('id').isUUID(), validate],
  ticketsController.downloadTicket
);

export default router;

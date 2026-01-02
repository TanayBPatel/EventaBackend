import express from 'express';
import { body, param } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import * as scanController from './controller.js';

const router = express.Router();

// Validate QR code
router.post(
  '/validate',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [
    body('qrPayload').notEmpty(),
    body('eventId').isUUID(),
    validate,
  ],
  scanController.validateQR
);

// Mark ticket as used
router.post(
  '/mark-used',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [
    body('ticketId').isUUID(),
    body('eventId').isUUID(),
    validate,
  ],
  scanController.markTicketUsed
);

// Get scan statistics
router.get(
  '/event/:id/stats',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [param('id').isUUID(), validate],
  scanController.getScanStats
);

// Get scan audit logs
router.get(
  '/event/:id/logs',
  authenticate,
  authorize('ORGANIZER', 'ADMIN'),
  [param('id').isUUID(), validate],
  scanController.getScanLogs
);

export default router;

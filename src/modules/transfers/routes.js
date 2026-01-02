import express from 'express';
import { body, param } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { authenticate } from '../../middleware/auth.js';
import * as transfersController from './controller.js';

const router = express.Router();

// Initiate transfer
router.post(
  '/',
  authenticate,
  [
    body('ticketId').isUUID(),
    body('toEmail').isEmail().normalizeEmail(),
    body('message').optional().trim(),
    validate,
  ],
  transfersController.initiateTransfer
);

// Get transfer details
router.get(
  '/:id',
  authenticate,
  [param('id').isUUID(), validate],
  transfersController.getTransfer
);

// Accept transfer
router.post(
  '/:id/accept',
  authenticate,
  [param('id').isUUID(), validate],
  transfersController.acceptTransfer
);

// Reject transfer
router.post(
  '/:id/reject',
  authenticate,
  [param('id').isUUID(), validate],
  transfersController.rejectTransfer
);

// List received transfers
router.get('/received/all', authenticate, transfersController.getReceivedTransfers);

// List sent transfers
router.get('/sent/all', authenticate, transfersController.getSentTransfers);

export default router;

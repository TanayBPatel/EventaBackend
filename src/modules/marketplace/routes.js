import express from 'express';
import { body, param } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { authenticate } from '../../middleware/auth.js';
import * as marketplaceController from './controller.js';

const router = express.Router();

// List ticket for sale
router.post(
  '/list',
  authenticate,
  [
    body('ticketId').isUUID(),
    body('price').isFloat({ min: 0 }),
    validate,
  ],
  marketplaceController.listTicket
);

// Get active listings
router.get('/', authenticate, marketplaceController.getListings);

// Buy ticket
router.post(
  '/:id/buy',
  authenticate,
  [param('id').isUUID(), validate],
  marketplaceController.buyTicket
);

// Cancel listing
router.post(
  '/:id/cancel',
  authenticate,
  [param('id').isUUID(), validate],
  marketplaceController.cancelListing
);

// Check status (Pollable)
router.get(
  '/:id/status',
  [param('id').isUUID(), validate],
  marketplaceController.checkListingStatus
);

// Dev only route to simulate webhook
router.post('/:id/simulate-webhook', authenticate, marketplaceController.simulateWebhook);

export default router;

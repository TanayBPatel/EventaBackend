import express from 'express';
import * as walletController from './controller.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validator.js';
import { body } from 'express-validator';

const router = express.Router();

router.use(authenticate);

router.get('/', walletController.getMyWallet);
router.get('/balance', walletController.getBalance);
router.get('/history', walletController.getMyHistory);

router.post(
  '/withdraw',
  [
    body('amount').isFloat({ min: 1.00 }).withMessage('Minimum withdrawal amount is 1.00'),
    body('payoutMethod').notEmpty().withMessage('Payout method is required'),
    body('payoutDetails').notEmpty().withMessage('Payout details are required')
  ],
  validate,
  walletController.requestWithdrawal
);

router.post(
  '/add-funds',
  [
    body('amount').isFloat({ min: 1.00 }).withMessage('Minimum deposit amount is 1.00')
  ],
  validate,
  walletController.addFunds
);

// Dev only route to simulate webhook
router.post('/:id/simulate-webhook', walletController.simulateWebhook);

export default router;

import express from 'express';
import { body } from 'express-validator';
import { validate } from '../../middleware/validator.js';
import { authenticate } from '../../middleware/auth.js';
import * as authController from './controller.js';

const router = express.Router();

// Register
router.post(
  '/register',
  [
    body('email').isEmail().normalizeEmail({
      gmail_remove_dots: false,
      gmail_remove_subaddress: false,
    }),
    body('password').isLength({ min: 6 }),
    body('name').trim().notEmpty(),
    body('role').optional().isIn(['USER', 'ORGANIZER']),
    validate,
  ],
  authController.register
);

// Login
router.post(
  '/login',
  [
    body('email').isEmail().normalizeEmail({
      gmail_remove_dots: false,
      gmail_remove_subaddress: false,
    }),
    body('password').notEmpty(),
    validate,
  ],
  authController.login
);

// Logout
router.post('/logout', authController.logout);

// Get current user
router.get('/me', authenticate, authController.getCurrentUser);

// Update profile
router.put(
  '/profile',
  authenticate,
  [
    body('name').optional().trim().notEmpty(),
    body('phone').optional().trim(),
    body('city').optional().isUUID(),
    validate,
  ],
  authController.updateProfile
);

// Change password
router.put(
  '/change-password',
  authenticate,
  [
    body('currentPassword').notEmpty(),
    body('newPassword').isLength({ min: 6 }),
    validate,
  ],
  authController.changePassword
);

export default router;

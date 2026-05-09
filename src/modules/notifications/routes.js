import express from 'express';
import { authenticate } from '../../middleware/auth.js';
import * as notificationsController from './controller.js';
import { param } from 'express-validator';
import { validate } from '../../middleware/validator.js';

const router = express.Router();

// List my notifications
router.get('/', authenticate, notificationsController.getNotifications);

// Mark as read
router.put(
  '/:id/read',
  authenticate,
  [param('id').isUUID(), validate],
  notificationsController.markAsRead
);

// Mark all as read
router.put('/read-all', authenticate, notificationsController.markAllAsRead);

// Delete notification
router.delete(
  '/:id',
  authenticate,
  [param('id').isUUID(), validate],
  notificationsController.deleteNotification
);

// Test notification
router.post('/test', authenticate, notificationsController.sendTestNotification);

export default router;

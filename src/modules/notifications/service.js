import { pool } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { redis } from '../../config/redis.js';

export const createNotification = async (userId, title, message, type, metadata = {}) => {
  try {
    const result = await pool.query(
      `INSERT INTO notifications (user_id, title, message, type, metadata)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [userId, title, message, type, JSON.stringify(metadata)]
    );

    const notification = result.rows[0];

    // Publish to Redis for real-time delivery via Socket.io
    await redis.publish('socket:notification', JSON.stringify({
      userId,
      ...notification
    }));

    return notification;
  } catch (error) {
    console.error('Error creating notification:', error);
    throw error;
  }
};

export const getUserNotifications = async (userId, filters) => {
  const { unreadOnly, page, limit } = filters;
  
  let query = `
    SELECT * FROM notifications
    WHERE user_id = $1
  `;
  
  const values = [userId];
  let paramCount = 2;
  
  if (unreadOnly) {
    query += ` AND is_read = false`;
  }
  
  query += ` ORDER BY created_at DESC`;
  
  const offset = (page - 1) * limit;
  query += ` LIMIT $${paramCount++} OFFSET $${paramCount++}`;
  values.push(limit, offset);
  
  const result = await pool.query(query, values);
  
  // Get unread count
  const countResult = await pool.query(
    'SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND is_read = false',
    [userId]
  );
  
  return {
    notifications: result.rows,
    unreadCount: parseInt(countResult.rows[0].count),
    pagination: {
      page,
      limit,
    },
  };
};

export const markNotificationAsRead = async (notificationId, userId) => {
  const result = await pool.query(
    'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2 RETURNING *',
    [notificationId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Notification not found', 404);
  }
};

export const markAllNotificationsAsRead = async (userId) => {
  await pool.query(
    'UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false',
    [userId]
  );
};

export const deleteNotification = async (notificationId, userId) => {
  const result = await pool.query(
    'DELETE FROM notifications WHERE id = $1 AND user_id = $2 RETURNING *',
    [notificationId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Notification not found', 404);
  }
};

import * as notificationsService from './service.js';

export const getNotifications = async (req, res, next) => {
  try {
    const { unreadOnly, page = 1, limit = 20 } = req.query;
    
    const result = await notificationsService.getUserNotifications(req.user.id, {
      unreadOnly: unreadOnly === 'true',
      page: parseInt(page),
      limit: parseInt(limit),
    });
    
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const markAsRead = async (req, res, next) => {
  try {
    await notificationsService.markNotificationAsRead(req.params.id, req.user.id);
    
    res.json({
      success: true,
      message: 'Notification marked as read',
    });
  } catch (error) {
    next(error);
  }
};

export const markAllAsRead = async (req, res, next) => {
  try {
    await notificationsService.markAllNotificationsAsRead(req.user.id);
    
    res.json({
      success: true,
      message: 'All notifications marked as read',
    });
  } catch (error) {
    next(error);
  }
};

export const deleteNotification = async (req, res, next) => {
  try {
    await notificationsService.deleteNotification(req.params.id, req.user.id);
    
    res.json({
      success: true,
      message: 'Notification deleted',
    });
  } catch (error) {
    next(error);
  }
};

export const sendTestNotification = async (req, res, next) => {
  try {
    const { pool } = await import('../../config/database.js');
    const usersResult = await pool.query('SELECT id FROM users');
    const userIds = usersResult.rows.map(r => r.id);

    const notifications = await Promise.all(userIds.map(userId => 
      notificationsService.createNotification(
        userId,
        'Global System Sync',
        `Broadcast test initiated by ${req.user.name}. All systems operational. 🚀`,
        'BROADCAST_TEST',
        { initiator: req.user.id }
      )
    ));

    res.json({
      success: true,
      message: `Broadcast sent to ${userIds.length} users`,
      count: userIds.length
    });
  } catch (error) {
    next(error);
  }
};

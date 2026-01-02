import { pool } from '../config/database.js';
import { createNotification } from '../modules/notifications/service.js';
import { sendEmail } from '../utils/emailService.js';

const sendNotifications = async () => {
  try {
    console.log('📧 Running notification sender job...');
    
    // Send reminders for events happening tomorrow
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    
    const tomorrowEnd = new Date(tomorrow);
    tomorrowEnd.setHours(23, 59, 59, 999);
    
    const eventsResult = await pool.query(
      `SELECT DISTINCT e.id, e.title, e.start_date, e.venue,
              t.user_id, u.email, u.name
       FROM events e
       JOIN tickets t ON e.id = t.event_id
       JOIN users u ON t.user_id = u.id
       WHERE e.start_date BETWEEN $1 AND $2
       AND e.status = 'PUBLISHED'
       AND t.status IN ('ACTIVE', 'LOCKED')`,
      [tomorrow, tomorrowEnd]
    );
    
    for (const event of eventsResult.rows) {
      try {
        // Create notification
        await createNotification(
          event.user_id,
          'Event Tomorrow!',
          `Your event "${event.title}" is tomorrow at ${event.venue}. Don't forget to bring your ticket!`,
          'EVENT_REMINDER',
          { eventId: event.id }
        );
        
        // Send email
        await sendEmail(
          event.email,
          'Event Reminder - Tomorrow!',
          `
            <h1>Event Tomorrow!</h1>
            <p>Hi ${event.name},</p>
            <p>This is a reminder that your event <strong>${event.title}</strong> is tomorrow.</p>
            <p><strong>Venue:</strong> ${event.venue}</p>
            <p><strong>Time:</strong> ${new Date(event.start_date).toLocaleString()}</p>
            <p>Make sure to download your ticket QR code before the event!</p>
          `
        );
        
        console.log(`Sent reminder to ${event.email} for event ${event.title}`);
      } catch (error) {
        console.error(`Error sending notification for event ${event.id}:`, error);
      }
    }
    
    console.log('✅ Notification sender job completed');
  } catch (error) {
    console.error('❌ Notification sender job error:', error);
  }
};

// Run every 1 hour
setInterval(sendNotifications, 60 * 60 * 1000);

// Run immediately on start
sendNotifications();

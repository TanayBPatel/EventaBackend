import { pool } from '../config/database.js';
import { generateQRCode } from '../utils/qrGenerator.js';
import { generateSharedSecretSeed } from '../utils/totpGenerator.js';
import { createNotification } from '../modules/notifications/service.js';
import { sendEventReminder } from '../utils/emailService.js';
import { subHours } from 'date-fns';
import { scheduleTicketLockNotification } from '../queue/controller.js';

const lockTickets = async () => {
  try {
    console.log('🔒 Running ticket lock job...');
    
    // Get events starting in 24 hours
    const lockTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const lockTimeEnd = new Date(Date.now() + 24 * 60 * 60 * 1000 + 5 * 60 * 1000); // 5 min window
    
    const eventsResult = await pool.query(
      `SELECT id, title, start_date 
       FROM events 
       WHERE start_date BETWEEN $1 AND $2 
       AND status = 'PUBLISHED'`,
      [lockTime, lockTimeEnd]
    );
    
    for (const event of eventsResult.rows) {
      console.log(`Processing event: ${event.title}`);
      
      // Get all active tickets for this event
      const ticketsResult = await pool.query(
        `SELECT t.*, u.email, u.name as user_name
         FROM tickets t
         JOIN users u ON t.user_id = u.id
         WHERE t.event_id = $1 
         AND t.status = 'ACTIVE' 
         AND t.is_locked = false`,
        [event.id]
      );
      
      for (const ticket of ticketsResult.rows) {
        try {
          // Generate QR code
          const qr = await generateQRCode();
          const sharedSecretSeed = generateSharedSecretSeed();
          
          // Lock ticket and store QR
          await pool.query(
            `UPDATE tickets 
             SET is_locked = true, locked_at = NOW(), qr_code = $1, qr_payload = $2, shared_secret_seed = $3, status = 'LOCKED'
             WHERE id = $4`,
            [qr.dataURL, qr.token, sharedSecretSeed, ticket.id]
          );
          
          // Create notification via queue (replaces direct createNotification)
          await scheduleTicketLockNotification({
            userId: ticket.user_id,
            ticketId: ticket.id,
            eventTitle: event.title,
            eventDate: event.start_date,
            email: ticket.email
          });
          
          console.log(`Locked ticket ${ticket.id} for user ${ticket.user_name}`);
        } catch (error) {
          console.error(`Error locking ticket ${ticket.id}:`, error);
        }
      }
      
      // Disable transfers for this event
      await pool.query(
        `UPDATE ticket_transfers 
         SET status = 'EXPIRED'
         WHERE ticket_id IN (
           SELECT id FROM tickets WHERE event_id = $1
         ) AND status = 'PENDING'`,
        [event.id]
      );
      
      console.log(`✅ Processed event: ${event.title}`);
    }
    
    console.log('✅ Ticket lock job completed');
  } catch (error) {
    console.error(' Ticket lock job error:', error);
  }
};

// Run every 5 minutes
setInterval(lockTickets, 5 * 60 * 1000);

// Run immediately on start
lockTickets();

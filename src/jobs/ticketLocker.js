import { pool } from '../config/database.js';
import { generateQRCode } from '../utils/qrGenerator.js';
import { generateSharedSecretSeed } from '../utils/totpGenerator.js';
import { createNotification } from '../modules/notifications/service.js';
import { sendEventReminder } from '../utils/emailService.js';
import { subHours } from 'date-fns';
import { scheduleTicketLockNotification } from '../queue/controller.js';

const lockTickets = async () => {
  try {
    console.log('🔒 Running ticket lifecycle job (locking & expiration)...');
    
    // 1. Expire active/locked tickets for events that have ended
    const expiredResult = await pool.query(
      `UPDATE tickets t
       SET status = 'EXPIRED'
       FROM events e
       WHERE t.event_id = e.id
         AND t.status IN ('ACTIVE', 'LOCKED')
         AND (e.end_date < NOW() OR (e.end_date IS NULL AND e.start_date < NOW() - INTERVAL '4 hours'))
       RETURNING t.id`
    );
    if (expiredResult.rowCount > 0) {
      console.log(`⏰ Transitioned ${expiredResult.rowCount} historical tickets to EXPIRED`);
    }

    // 2. Get events starting within next 24 hours that haven't ended yet
    const eventsResult = await pool.query(
      `SELECT id, title, start_date 
       FROM events 
       WHERE start_date <= NOW() + INTERVAL '24 hours'
         AND (end_date >= NOW() OR (end_date IS NULL AND start_date >= NOW() - INTERVAL '4 hours'))
         AND status = 'PUBLISHED'`
    );
    
    for (const event of eventsResult.rows) {
      // Get all active tickets for this event needing locking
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
          
          // Create notification via queue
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
    }
    
    console.log('✅ Ticket lifecycle job completed');
  } catch (error) {
    console.error('❌ Ticket lock job error:', error);
  }
};

// Run every 5 minutes
setInterval(lockTickets, 5 * 60 * 1000);

// Run immediately on start
lockTickets();

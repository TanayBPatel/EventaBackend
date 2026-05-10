import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { scheduleOrganizerNotification } from '../../queue/controller.js';
import { verifyTOTP } from '../../utils/totpGenerator.js';

export const validateOffline = (sharedSecretSeed, providedTotp, timestampMs = Date.now()) => {
  if (!sharedSecretSeed || !providedTotp) {
    return {
      valid: false,
      reason: 'MISSING_INPUT',
      message: 'sharedSecretSeed and providedTotp are required',
    };
  }

  const verification = verifyTOTP(sharedSecretSeed, String(providedTotp), timestampMs);
  if (!verification.valid) {
    return {
      valid: false,
      reason: 'INVALID_TOTP',
      message: 'Provided TOTP is invalid for current/previous window',
    };
  }

  return {
    valid: true,
    mode: 'OFFLINE',
    windowOffset: verification.windowOffset,
    message: verification.windowOffset === 0 ? 'TOTP valid in current window' : 'TOTP valid in previous window',
  };
};

export const validateQRCode = async (qrToken, eventId, scannerId) => {
  // Get ticket details by QR token
  const ticketResult = await pool.query(
    `SELECT t.*, 
            u.name as user_name, u.email as user_email,
            s.seat_number, s.section,
            e.title as event_title, e.start_date
     FROM tickets t
     JOIN users u ON t.user_id = u.id
     JOIN seats s ON t.seat_id = s.id
     JOIN events e ON t.event_id = e.id
     WHERE t.qr_payload = $1 AND t.event_id = $2`,
    [qrToken, eventId]
  );
  
  if (ticketResult.rows.length === 0) {
    throw new AppError('Invalid QR code or ticket not found', 404);
  }
  
  const ticket = ticketResult.rows[0];
  
  // Validate ticket status
  if (ticket.status === 'USED') {
    return {
      valid: false,
      reason: 'ALREADY_USED',
      message: 'This ticket has already been used',
      usedAt: ticket.used_at,
    };
  }
  
  if (ticket.status === 'CANCELLED') {
    return {
      valid: false,
      reason: 'CANCELLED',
      message: 'This ticket has been cancelled',
    };
  }
  
  if (ticket.status === 'TRANSFERRED') {
    return {
      valid: false,
      reason: 'TRANSFERRED',
      message: 'This ticket has been transferred to another user',
    };
  }
  
  if (!ticket.is_locked) {
    return {
      valid: false,
      reason: 'NOT_LOCKED',
      message: 'This ticket has not been locked yet',
    };
  }
  
  // All validations passed
  return {
    valid: true,
    ticket: {
      id: ticket.id,
      ticketNumber: ticket.ticket_number,
      userName: ticket.user_name,
      userEmail: ticket.user_email,
      seatNumber: ticket.seat_number,
      section: ticket.section,
      eventTitle: ticket.event_title,
    },
  };
};

export const markTicketAsUsed = async (qrToken, eventId, scannerId) => {
  return await transaction(async (client) => {
    // Update ticket status directly using QR token
    const result = await client.query(
      `UPDATE tickets
       SET
         status = 'USED',
         used_at = NOW(),
         scanned_by = $2
       WHERE
         qr_payload = $1
         AND event_id = $3
         AND status = 'ACTIVE'
         AND is_locked = true
       RETURNING
         id, booking_id, user_id, event_id, seat_id`,
      [qrToken, scannerId, eventId]
    );

    if (result.rowCount === 0) {
      throw new AppError('Invalid ticket or ticket already used', 400);
    }

    const ticket = result.rows[0];
    
    // Notify organizer and attendee of ticket scan
    const eventResult = await client.query(
      'SELECT title, organizer_id FROM events WHERE id = $1',
      [eventId]
    );
    
    if (eventResult.rows.length > 0) {
      const event = eventResult.rows[0];
      // Notify organizer
      await scheduleOrganizerNotification({
        organizerId: event.organizer_id,
        eventTitle: event.title,
        type: 'TICKET_SCAN',
        metadata: { ticketId: ticket.id, scannerId }
      });

      // Notify the user (attendee)
      const { createNotification } = await import('../notifications/service.js');
      await createNotification(
        ticket.user_id,
        'Entry Confirmed',
        `Your ticket for "${event.title}" has been successfully scanned. Enjoy the event!`,
        'TICKET_SCANNED',
        { eventId, ticketId: ticket.id }
      );
    }
    
    // Log in audit
    await client.query(
      `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        scannerId,
        'TICKET_ENTRY',
        'ticket',
        ticket.id,
        JSON.stringify({ eventId, scanTime: new Date() }),
      ]
    );
    
    return ticket;
  });
};

export const getEventScanStats = async (eventId, userId, userRole) => {
  // Check if user is organizer or admin
  if (userRole !== 'ADMIN') {
    const eventCheck = await pool.query(
      'SELECT organizer_id FROM events WHERE id = $1',
      [eventId]
    );
    
    if (eventCheck.rows.length === 0) {
      throw new AppError('Event not found', 404);
    }
    
    if (eventCheck.rows[0].organizer_id !== userId) {
      throw new AppError('Not authorized to view this event', 403);
    }
  }
  
  const result = await pool.query(
    `SELECT 
      (SELECT COUNT(*) FROM tickets WHERE event_id = $1) as total_tickets,
      (SELECT COUNT(*) FROM tickets WHERE event_id = $1 AND status = 'USED') as scanned_tickets,
      (SELECT COUNT(*) FROM tickets WHERE event_id = $1 AND status = 'ACTIVE') as pending_tickets,
      (SELECT COUNT(*) FROM tickets WHERE event_id = $1 AND status = 'LOCKED') as locked_tickets,
      (SELECT COUNT(*) FROM tickets WHERE event_id = $1 AND status = 'CANCELLED') as cancelled_tickets`,
    [eventId]
  );
  
  return result.rows[0];
};

export const getEventScanLogs = async (eventId, userId, userRole, pagination) => {
  // Check authorization
  if (userRole !== 'ADMIN') {
    const eventCheck = await pool.query(
      'SELECT organizer_id FROM events WHERE id = $1',
      [eventId]
    );
    
    if (eventCheck.rows.length === 0) {
      throw new AppError('Event not found', 404);
    }
    
    if (eventCheck.rows[0].organizer_id !== userId) {
      throw new AppError('Not authorized to view this event', 403);
    }
  }
  
  const { page, limit } = pagination;
  const offset = (page - 1) * limit;
  
  const result = await pool.query(
    `SELECT al.*, 
            u.name as user_name,
            t.ticket_number,
            s.seat_number
     FROM audit_logs al
     JOIN tickets t ON al.resource_id::uuid = t.id
     JOIN users u ON t.user_id = u.id
     JOIN seats s ON t.seat_id = s.id
     WHERE al.action = 'TICKET_ENTRY' 
       AND al.metadata->>'eventId' = $1
     ORDER BY al.created_at DESC
     LIMIT $2 OFFSET $3`,
    [eventId, limit, offset]
  );
  
  return {
    logs: result.rows,
    pagination: {
      page,
      limit,
    },
  };
};

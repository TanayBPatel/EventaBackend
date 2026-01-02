import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { verifyQRPayload } from '../../utils/encryption.js';

export const validateQRCode = async (qrPayload, eventId, scannerId) => {
  // Verify QR signature
  const payload = verifyQRPayload(qrPayload);
  
  if (!payload) {
    throw new AppError('Invalid QR code', 400);
  }
  
  // Check if QR matches event
  if (payload.eventId !== eventId) {
    throw new AppError('QR code does not match this event', 400);
  }
  
  // Get ticket details
  const ticketResult = await pool.query(
    `SELECT t.*, 
            u.name as user_name, u.email as user_email,
            s.seat_number, s.section,
            e.title as event_title, e.start_date
     FROM tickets t
     JOIN users u ON t.user_id = u.id
     JOIN seats s ON t.seat_id = s.id
     JOIN events e ON t.event_id = e.id
     WHERE t.id = $1 AND t.event_id = $2`,
    [payload.ticketId, eventId]
  );
  
  if (ticketResult.rows.length === 0) {
    throw new AppError('Ticket not found', 404);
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
  
  // Check if QR matches ticket
  if (ticket.qr_payload !== qrPayload) {
    return {
      valid: false,
      reason: 'INVALID_QR',
      message: 'QR code does not match ticket',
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

export const markTicketAsUsed = async (ticketId, eventId, scannerId) => {
  return await transaction(async (client) => {
    // Get ticket
    const ticketResult = await client.query(
      `SELECT * FROM tickets WHERE id = $1 AND event_id = $2 FOR UPDATE`,
      [ticketId, eventId]
    );
    
    if (ticketResult.rows.length === 0) {
      throw new AppError('Ticket not found', 404);
    }
    
    const ticket = ticketResult.rows[0];
    
    if (ticket.status === 'USED') {
      throw new AppError('Ticket has already been used', 400);
    }
    
    if (ticket.status !== 'ACTIVE' && ticket.status !== 'LOCKED') {
      throw new AppError('Ticket is not valid for entry', 400);
    }
    
    // Mark as used
    await client.query(
      `UPDATE tickets 
       SET status = $1, used_at = NOW(), scanned_by = $2
       WHERE id = $3`,
      ['USED', scannerId, ticketId]
    );
    
    // Log in audit
    await client.query(
      `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        scannerId,
        'TICKET_ENTRY',
        'ticket',
        ticketId,
        JSON.stringify({ eventId, scanTime: new Date() }),
      ]
    );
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

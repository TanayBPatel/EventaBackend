import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { scheduleOrganizerNotification } from '../../queue/controller.js';
import { verifyTOTP } from '../../utils/totpGenerator.js';

const checkTicketStatus = (ticket) => {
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

  // Check event expiration / lifecycle
  const now = new Date();
  const eventEnd = ticket.end_date 
    ? new Date(ticket.end_date) 
    : (ticket.start_date ? new Date(new Date(ticket.start_date).getTime() + 4 * 3600 * 1000) : null);

  if (ticket.status === 'EXPIRED' || (eventEnd && now > eventEnd)) {
    return {
      valid: false,
      reason: 'EXPIRED',
      message: 'Event has ended. Ticket is expired and cannot be used for admission.',
    };
  }

  if (!ticket.is_locked) {
    return {
      valid: false,
      reason: 'NOT_LOCKED',
      message: 'This ticket has not been locked yet',
    };
  }

  return null; // All checks passed
};

const getTicketStateForValidation = async (qrPayload, eventId) => {
  if (qrPayload.includes(':')) {
    const [ticketId] = qrPayload.split(':');
    const result = await pool.query(
      `SELECT t.id, t.status, t.used_at, e.start_date, e.end_date
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       WHERE t.id = $1 AND t.event_id = $2`,
      [ticketId, eventId]
    );
    return result.rows[0] || null;
  }

  const result = await pool.query(
    `SELECT t.id, t.status, t.used_at, e.start_date, e.end_date
     FROM tickets t
     JOIN events e ON t.event_id = e.id
     WHERE t.qr_payload = $1 AND t.event_id = $2`,
    [qrPayload, eventId]
  );
  return result.rows[0] || null;
};

// Path A: OFFLINE mode validation (TOTP-based)
export const validateOfflineMode = async (ticketId, providedTotp, eventId) => {
  // Get ticket with seed
  const ticketResult = await pool.query(
    `SELECT t.*, 
            u.name as user_name, u.email as user_email,
            s.seat_number, s.section,
            e.title as event_title, e.start_date, e.end_date
     FROM tickets t
     JOIN users u ON t.user_id = u.id
     JOIN seats s ON t.seat_id = s.id
     JOIN events e ON t.event_id = e.id
     WHERE t.id = $1 AND t.event_id = $2`,
    [ticketId, eventId]
  );

  if (ticketResult.rows.length === 0) {
    throw new AppError('Ticket not found', 404);
  }

  const ticket = ticketResult.rows[0];

  // Anti-fraud: check USED and EXPIRED status FIRST
  const statusCheck = checkTicketStatus(ticket);
  if (statusCheck) return statusCheck;

  if (!ticket.shared_secret_seed) {
    return {
      valid: false,
      reason: 'NO_SEED',
      message: 'No offline seed available for this ticket',
    };
  }

  const verification = verifyTOTP(ticket.shared_secret_seed, String(providedTotp), Date.now());
  if (!verification.valid) {
    return {
      valid: false,
      reason: 'INVALID_TOTP',
      message: 'Provided TOTP is invalid',
    };
  }

  return {
    valid: true,
    mode: 'OFFLINE',
    windowOffset: verification.windowOffset,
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

// Path B: ONLINE mode validation (server-signed token)
export const validateOnlineMode = async (qrToken, eventId) => {
  const ticketResult = await pool.query(
    `SELECT t.*, 
            u.name as user_name, u.email as user_email,
            s.seat_number, s.section,
            e.title as event_title, e.start_date, e.end_date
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

  // Anti-fraud: check USED and EXPIRED status FIRST
  const statusCheck = checkTicketStatus(ticket);
  if (statusCheck) return statusCheck;

  return {
    valid: true,
    mode: 'ONLINE',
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

// Unified validate: detect payload format and route
export const validateQRCode = async (qrPayload, eventId, _scannerId) => {
  if (!qrPayload || !eventId) {
    throw new AppError('qrPayload and eventId required', 400);
  }

  // Hard gate: reject previously used or expired tickets before token/TOTP validation
  const ticketState = await getTicketStateForValidation(qrPayload, eventId);
  if (ticketState?.status === 'USED') {
    throw new AppError('ENTRY REJECTED: TICKET ALREADY SCANNED', 403);
  }

  const now = new Date();
  const eventEnd = ticketState?.end_date 
    ? new Date(ticketState.end_date) 
    : (ticketState?.start_date ? new Date(new Date(ticketState.start_date).getTime() + 4 * 3600 * 1000) : null);

  if (ticketState?.status === 'EXPIRED' || (eventEnd && now > eventEnd)) {
    throw new AppError('ENTRY REJECTED: TICKET EXPIRED (EVENT ENDED)', 403);
  }

  // Detect format: "ticketId:totp" = offline, else token = online
  if (qrPayload.includes(':')) {
    const [ticketId, totp] = qrPayload.split(':');
    return validateOfflineMode(ticketId, totp, eventId);
  }

  return validateOnlineMode(qrPayload, eventId);
};

export const markTicketAsUsed = async (qrPayload, eventId, scannerId) => {
  return await transaction(async (client) => {
    // Verify event is not in the past
    const eventCheck = await client.query(
      `SELECT title, start_date, end_date FROM events WHERE id = $1`,
      [eventId]
    );
    if (eventCheck.rows.length === 0) {
      throw new AppError('Event not found', 404);
    }
    const evt = eventCheck.rows[0];
    const now = new Date();
    const evtEnd = evt.end_date 
      ? new Date(evt.end_date) 
      : (evt.start_date ? new Date(new Date(evt.start_date).getTime() + 4 * 3600 * 1000) : null);
    if (evtEnd && now > evtEnd) {
      throw new AppError('Event has ended. Ticket is expired and cannot be admitted.', 400);
    }

    let query, params;

    // Detect format: "ticketId:totp" = offline, else token = online
    if (qrPayload.includes(':')) {
      // Offline mode: parse "ticketId:totp"
      const [ticketId] = qrPayload.split(':');
      query = `UPDATE tickets
       SET
         status = 'USED',
         used_at = NOW(),
         scanned_by = $2
       WHERE
         id = $1
         AND event_id = $3
         AND status IN ('ACTIVE', 'LOCKED')
         AND is_locked = true
       RETURNING
         id, booking_id, user_id, event_id, seat_id`;
      params = [ticketId, scannerId, eventId];
    } else {
      // Online mode: use qr_payload token
      query = `UPDATE tickets
       SET
         status = 'USED',
         used_at = NOW(),
         scanned_by = $2
       WHERE
         qr_payload = $1
         AND event_id = $3
         AND status IN ('ACTIVE', 'LOCKED')
         AND is_locked = true
       RETURNING
         id, booking_id, user_id, event_id, seat_id`;
      params = [qrPayload, scannerId, eventId];
    }

    const result = await client.query(query, params);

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

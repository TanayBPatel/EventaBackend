import { pool, isDbAvailable } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { generateQRCode } from '../../utils/qrGenerator.js';
import { generateSharedSecretSeed, generateTOTP } from '../../utils/totpGenerator.js';
import { subHours } from 'date-fns';

let ticketTotpColumnsEnsured = false;

const ensureTicketTotpColumns = async () => {
  if (ticketTotpColumnsEnsured) return;

  await pool.query(
    `ALTER TABLE tickets
     ADD COLUMN IF NOT EXISTS shared_secret_seed VARCHAR(32)`
  );

  ticketTotpColumnsEnsured = true;
};

export const getTicketById = async (ticketId, userId) => {
  if (!isDbAvailable()) {
    throw new AppError('Database currently unavailable', 503);
  }
  const result = await pool.query(
    `SELECT t.*, 
            e.title as event_title, e.venue, e.start_date, e.end_date,
            s.seat_number, s.section,
            b.total_amount
     FROM tickets t
     JOIN events e ON t.event_id = e.id
     JOIN seats s ON t.seat_id = s.id
     JOIN bookings b ON t.booking_id = b.id
     WHERE t.id = $1 AND t.user_id = $2`,
    [ticketId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Ticket not found', 404);
  }
  
  const ticket = result.rows[0];
  const now = new Date();
  const eventEnd = ticket.end_date 
    ? new Date(ticket.end_date) 
    : (ticket.start_date ? new Date(new Date(ticket.start_date).getTime() + 4 * 3600 * 1000) : null);

  if (ticket.status === 'ACTIVE' || ticket.status === 'LOCKED') {
    if (eventEnd && now > eventEnd) {
      ticket.status = 'EXPIRED';
    }
  }
  ticket.is_expired = ticket.status === 'EXPIRED';

  return ticket;
};

export const getUserTickets = async (userId, filters) => {
  if (!isDbAvailable()) {
    throw new AppError('Database currently unavailable', 503);
  }
  const { status, page = 1, limit = 20 } = filters;
  
  let query = `
    SELECT t.*, 
           e.title as event_title, e.venue, e.start_date, e.end_date, e.banner_image,
           s.seat_number, s.section,
           c.name as category_name
    FROM tickets t
    JOIN events e ON t.event_id = e.id
    JOIN seats s ON t.seat_id = s.id
    LEFT JOIN categories c ON e.category_id = c.id
    WHERE t.user_id = $1
  `;
  
  const values = [userId];
  let paramCount = 2;
  
  if (status) {
    query += ` AND t.status = $${paramCount++}`;
    values.push(status);
  }
  
  query += ` ORDER BY e.start_date ASC`;
  
  const offset = (page - 1) * limit;
  query += ` LIMIT $${paramCount++} OFFSET $${paramCount++}`;
  values.push(limit, offset);
  
  const result = await pool.query(query, values);
  
  const now = new Date();
  const tickets = result.rows.map(t => {
    const eventEnd = t.end_date 
      ? new Date(t.end_date) 
      : (t.start_date ? new Date(new Date(t.start_date).getTime() + 4 * 3600 * 1000) : null);
    let effectiveStatus = t.status;
    if (t.status === 'ACTIVE' || t.status === 'LOCKED') {
      if (eventEnd && now > eventEnd) {
        effectiveStatus = 'EXPIRED';
      }
    }
    return {
      ...t,
      status: effectiveStatus,
      is_expired: effectiveStatus === 'EXPIRED',
    };
  });

  return {
    tickets,
    pagination: {
      page,
      limit,
    },
  };
};

export const getTicketQRCode = async (ticketId, userId) => {
  await ensureTicketTotpColumns();
  if (!isDbAvailable()) {
    throw new AppError('Database currently unavailable', 503);
  }
  const ticket = await getTicketById(ticketId, userId);
  
  const now = new Date();
  const eventEnd = ticket.end_date 
    ? new Date(ticket.end_date) 
    : (ticket.start_date ? new Date(new Date(ticket.start_date).getTime() + 4 * 3600 * 1000) : null);

  if (ticket.status === 'EXPIRED' || (eventEnd && now > eventEnd)) {
    throw new AppError('This event has already ended. Ticket is expired and cannot be accessed for entry.', 400);
  }

  // Check if ticket is locked (QR available)
  if (!ticket.is_locked) {
    // Check if event is within 24 hours
    const eventStartDate = new Date(ticket.start_date);
    const lockTime = subHours(eventStartDate, 24);
    
    if (now < lockTime) {
      throw new AppError('QR code will be available 24 hours before the event', 403);
    }
    
    // Lock the ticket and generate QR
    const qr = await generateQRCode();
    const sharedSecretSeed = generateSharedSecretSeed();
    
    await pool.query(
      `UPDATE tickets 
       SET is_locked = true, locked_at = NOW(), qr_code = $1, qr_payload = $2, shared_secret_seed = $3
       WHERE id = $4`,
      [qr.dataURL, qr.token, sharedSecretSeed, ticketId]
    );
    
    return {
      qrCode: qr.dataURL,
      qrToken: qr.token,
      sharedSecretSeed,
      ticketNumber: ticket.ticket_number,
      eventTitle: ticket.event_title,
      seatNumber: ticket.seat_number,
    };
  }
  
  // Return existing QR
  if (!ticket.qr_code) {
    throw new AppError('QR code not available', 404);
  }
  
  return {
    qrCode: ticket.qr_code,
    qrToken: ticket.qr_payload,
    ticketNumber: ticket.ticket_number,
    eventTitle: ticket.event_title,
    seatNumber: ticket.seat_number,
  };
};

export const getTicketTimeSlicedQR = async (ticketId, userId) => {
  await ensureTicketTotpColumns();
  if (!isDbAvailable()) {
    throw new AppError('Database currently unavailable', 503);
  }

  let ticket = await getTicketById(ticketId, userId);

  const now = new Date();
  const eventEnd = ticket.end_date 
    ? new Date(ticket.end_date) 
    : (ticket.start_date ? new Date(new Date(ticket.start_date).getTime() + 4 * 3600 * 1000) : null);

  if (ticket.status === 'EXPIRED' || (eventEnd && now > eventEnd)) {
    throw new AppError('This event has already ended. Ticket is expired and cannot be accessed for entry.', 400);
  }

  if (!ticket.is_locked) {
    await getTicketQRCode(ticketId, userId);
    ticket = await getTicketById(ticketId, userId);
  }

  let sharedSecretSeed = ticket.shared_secret_seed;
  if (!sharedSecretSeed) {
    sharedSecretSeed = generateSharedSecretSeed();
    await pool.query(
      `UPDATE tickets
       SET shared_secret_seed = $1
       WHERE id = $2`,
      [sharedSecretSeed, ticketId]
    );
  }

  const { totp, nextRotationIn, timeCounter } = generateTOTP(sharedSecretSeed);

  return {
    ticketId: ticket.id,
    ticketNumber: ticket.ticket_number,
    eventTitle: ticket.event_title,
    seatNumber: ticket.seat_number,
    totp,
    nextRotationIn,
    timeCounter,
    fallbackQrToken: ticket.qr_payload,
    sharedSecretSeed,
  };
};

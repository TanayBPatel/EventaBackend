import { pool } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { generateQRCode } from '../../utils/qrGenerator.js';
import { subHours } from 'date-fns';

export const getTicketById = async (ticketId, userId) => {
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
  
  return result.rows[0];
};

export const getUserTickets = async (userId, filters) => {
  const { status, page, limit } = filters;
  
  let query = `
    SELECT t.*, 
           e.title as event_title, e.venue, e.start_date, e.banner_image,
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
  
  return {
    tickets: result.rows,
    pagination: {
      page,
      limit,
    },
  };
};

export const getTicketQRCode = async (ticketId, userId) => {
  const ticket = await getTicketById(ticketId, userId);
  
  // Check if ticket is locked (QR available)
  if (!ticket.is_locked) {
    // Check if event is within 24 hours
    const eventStartDate = new Date(ticket.start_date);
    const lockTime = subHours(eventStartDate, 24);
    const now = new Date();
    
    if (now < lockTime) {
      throw new AppError('QR code will be available 24 hours before the event', 403);
    }
    
    // Lock the ticket and generate QR
    const qr = await generateQRCode();
    
    await pool.query(
      `UPDATE tickets 
       SET is_locked = true, locked_at = NOW(), qr_code = $1, qr_payload = $2
       WHERE id = $3`,
      [qr.dataURL, qr.token, ticketId]
    );
    
    return {
      qrCode: qr.dataURL,
      qrToken: qr.token, // Exposing token for testing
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
    qrToken: ticket.qr_payload, // Exposing token for testing
    ticketNumber: ticket.ticket_number,
    eventTitle: ticket.event_title,
    seatNumber: ticket.seat_number,
  };
};

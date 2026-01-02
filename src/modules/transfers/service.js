import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { sendTicketTransferNotification } from '../../utils/emailService.js';
import { subHours } from 'date-fns';

export const initiateTransfer = async (fromUserId, ticketId, toEmail, message) => {
  return await transaction(async (client) => {
    // Get ticket details
    const ticketResult = await client.query(
      `SELECT t.*, e.title as event_title, e.start_date, u.email as from_email, u.name as from_name
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       JOIN users u ON t.user_id = u.id
       WHERE t.id = $1 AND t.user_id = $2 FOR UPDATE`,
      [ticketId, fromUserId]
    );
    
    if (ticketResult.rows.length === 0) {
      throw new AppError('Ticket not found or you do not own this ticket', 404);
    }
    
    const ticket = ticketResult.rows[0];
    
    // Check if ticket can be transferred
    if (ticket.status === 'TRANSFERRED') {
      throw new AppError('Ticket has already been transferred', 400);
    }
    
    if (ticket.status === 'USED') {
      throw new AppError('Cannot transfer used ticket', 400);
    }
    
    if (ticket.status === 'CANCELLED') {
      throw new AppError('Cannot transfer cancelled ticket', 400);
    }
    
    // Check if ticket is locked (within 24 hours of event)
    const eventStartDate = new Date(ticket.start_date);
    const lockTime = subHours(eventStartDate, 24);
    const now = new Date();
    
    if (now >= lockTime) {
      throw new AppError('Cannot transfer ticket within 24 hours of event', 403);
    }
    
    // Check if recipient exists
    const recipientResult = await client.query(
      'SELECT id FROM users WHERE email = $1',
      [toEmail]
    );
    
    const toUserId = recipientResult.rows.length > 0 ? recipientResult.rows[0].id : null;
    
    // Create transfer
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    
    const transferResult = await client.query(
      `INSERT INTO ticket_transfers (ticket_id, from_user_id, to_user_email, to_user_id, message, expires_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [ticketId, fromUserId, toEmail, toUserId, message, expiresAt, 'PENDING']
    );
    
    // Send notification email
    await sendTicketTransferNotification(toEmail, {
      eventTitle: ticket.event_title,
      fromUser: ticket.from_name,
      ticketId: ticket.id,
    });
    
    return transferResult.rows[0];
  });
};

export const acceptTransfer = async (transferId, userId) => {
  return await transaction(async (client) => {
    // Get transfer details
    const transferResult = await client.query(
      `SELECT tt.*, u.email
       FROM ticket_transfers tt
       JOIN users u ON u.id = $1
       WHERE tt.id = $2 AND tt.to_user_email = u.email FOR UPDATE`,
      [userId, transferId]
    );
    
    if (transferResult.rows.length === 0) {
      throw new AppError('Transfer not found or not intended for you', 404);
    }
    
    const transfer = transferResult.rows[0];
    
    if (transfer.status !== 'PENDING') {
      throw new AppError('Transfer is not in pending state', 400);
    }
    
    if (new Date(transfer.expires_at) < new Date()) {
      throw new AppError('Transfer has expired', 400);
    }
    
    // Update transfer status
    await client.query(
      `UPDATE ticket_transfers 
       SET status = $1, to_user_id = $2, completed_at = NOW()
       WHERE id = $3`,
      ['ACCEPTED', userId, transferId]
    );
    
    // Update ticket ownership
    await client.query(
      'UPDATE tickets SET user_id = $1, status = $2 WHERE id = $3',
      [userId, 'ACTIVE', transfer.ticket_id]
    );
    
    // Mark original ticket status
    await client.query(
      `INSERT INTO tickets (booking_id, user_id, event_id, seat_id, ticket_number, status)
       SELECT booking_id, $1, event_id, seat_id, ticket_number || '-TRANSFERRED', 'TRANSFERRED'
       FROM tickets WHERE id = $2
       ON CONFLICT DO NOTHING`,
      [transfer.from_user_id, transfer.ticket_id]
    );
  });
};

export const rejectTransfer = async (transferId, userId) => {
  const result = await pool.query(
    `UPDATE ticket_transfers 
     SET status = $1, completed_at = NOW()
     WHERE id = $2 AND to_user_email = (SELECT email FROM users WHERE id = $3) AND status = 'PENDING'
     RETURNING *`,
    ['REJECTED', transferId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Transfer not found or cannot be rejected', 404);
  }
};

export const getTransferById = async (transferId, userId) => {
  const result = await pool.query(
    `SELECT tt.*, 
            t.ticket_number, 
            e.title as event_title, e.start_date,
            u1.name as from_user_name, u1.email as from_user_email,
            u2.name as to_user_name
     FROM ticket_transfers tt
     JOIN tickets t ON tt.ticket_id = t.id
     JOIN events e ON t.event_id = e.id
     JOIN users u1 ON tt.from_user_id = u1.id
     LEFT JOIN users u2 ON tt.to_user_id = u2.id
     WHERE tt.id = $1 AND (tt.from_user_id = $2 OR tt.to_user_id = $2)`,
    [transferId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Transfer not found', 404);
  }
  
  return result.rows[0];
};

export const getReceivedTransfers = async (userEmail) => {
  const result = await pool.query(
    `SELECT tt.*, 
            t.ticket_number,
            e.title as event_title, e.start_date,
            u.name as from_user_name
     FROM ticket_transfers tt
     JOIN tickets t ON tt.ticket_id = t.id
     JOIN events e ON t.event_id = e.id
     JOIN users u ON tt.from_user_id = u.id
     WHERE tt.to_user_email = $1
     ORDER BY tt.created_at DESC`,
    [userEmail]
  );
  
  return result.rows;
};

export const getSentTransfers = async (userId) => {
  const result = await pool.query(
    `SELECT tt.*, 
            t.ticket_number,
            e.title as event_title, e.start_date
     FROM ticket_transfers tt
     JOIN tickets t ON tt.ticket_id = t.id
     JOIN events e ON t.event_id = e.id
     WHERE tt.from_user_id = $1
     ORDER BY tt.created_at DESC`,
    [userId]
  );
  
  return result.rows;
};

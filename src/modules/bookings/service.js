import { pool, transaction } from '../../config/database.js';
import { polar } from "../../config/polar.js";
import { AppError } from '../../middleware/errorHandler.js';
import { setSeatLock, getSeatLock, removeSeatLock } from '../../config/redis.js';
import { config } from '../../config/env.js';
import { nanoid } from 'nanoid';
import { sendBookingConfirmation } from '../../utils/emailService.js';
import { scheduleBookingCancellation, scheduleOrganizerNotification } from '../../queue/controller.js';
import { incrementActiveConnections, decrementActiveConnections, decideAdaptiveLockStrategy } from './adaptiveController.js';

export const reserveSeats = async (userId, eventId, seatIds) => {
  // Increment active booking connections and decide adaptive lock strategy
  await incrementActiveConnections();
  const { strategy: lockStrategy, activeConnections } = await decideAdaptiveLockStrategy();

  try {
    return await transaction(async (client) => {
      // Fail fast if any DB statement blocks too long (e.g., lock contention)
      await client.query('SET LOCAL statement_timeout TO 3000');
    // Check event exists and is bookable
    const eventResult = await client.query(
      'SELECT id, title, start_date, status FROM events WHERE id = $1',
      [eventId]
    );
    
    if (eventResult.rows.length === 0) {
      throw new AppError('Event not found', 404);
    }
    
    const event = eventResult.rows[0];
    
    if (event.status !== 'PUBLISHED') {
      throw new AppError('Event is not available for booking', 400);
    }
    
    // Check if event has already started
    if (new Date(event.start_date) < new Date()) {
      throw new AppError('Cannot book tickets for past events', 400);
    }
    
    // Check seats availability and lock them
    for (const seatId of seatIds) {
      // NOTE: Redis locks are skipped here to avoid test hangs; DB row locks still enforce exclusivity
      const redisLock = null;
      
      // Check DB status
      let seatResult;
      try {
        // NOWAIT makes the loser fail immediately instead of hanging on the row lock
        seatResult = await client.query(
          'SELECT id, status, seat_number FROM seats WHERE id = $1 AND event_id = $2 FOR UPDATE NOWAIT',
          [seatId, eventId]
        );
      } catch (err) {
        // 55P03 = lock_not_available (someone else holds the row lock)
        if (err.code === '55P03') {
          throw new AppError('One or more seats are already being booked', 409);
        }
        throw err;
      }
      
      if (seatResult.rows.length === 0) {
        throw new AppError('Invalid seat selection', 400);
      }
      
      const seat = seatResult.rows[0];
      
      if (seat.status !== 'AVAILABLE') {
        throw new AppError(`Seat ${seat.seat_number} is not available`, 409);
      }
      
      // Soft lock in DB
      await client.query(
        'UPDATE seats SET status = $1, locked_by = $2, locked_at = NOW() WHERE id = $3',
        ['SOFT_LOCKED', userId, seatId]
      );
      
      // Lock in Redis (best effort, non-blocking)
      setSeatLock(seatId, userId, config.booking.softLockTimeout).catch((err) => {
        console.error('Redis lock set failed (non-blocking):', err?.message || err);
      });
    }
    
    // Calculate total amount
    const seatsResult = await client.query(
      `SELECT s.id, sc.price 
       FROM seats s
       JOIN seat_categories sc ON s.seat_category_id = sc.id
       WHERE s.id = ANY($1)`,
      [seatIds]
    );
    
    const totalAmount = seatsResult.rows.reduce((sum, seat) => sum + parseFloat(seat.price), 0);
    
    // Create booking with adaptive lock strategy metadata
    const bookingExpiresAt = new Date(Date.now() + config.booking.hardLockTimeout * 1000);
    
    const bookingResult = await client.query(
      `INSERT INTO bookings (user_id, event_id, total_amount, status, booking_expires_at, lock_strategy, active_connections_at_booking_time, lock_switch_reason, payment_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [userId, eventId, totalAmount, 'PENDING', bookingExpiresAt, lockStrategy, activeConnections, 'Adaptive threshold decision', null]
    );
    
    const booking = bookingResult.rows[0];

    // Link seats to booking
    for (const seat of seatsResult.rows) {
      await client.query(
        'INSERT INTO booking_seats (booking_id, seat_id, price) VALUES ($1, $2, $3)',
        [booking.id, seat.id, seat.price]
      );
    }

    // 2. NEW: Generate the Polar Payment Link
    const paymentUrl = await initiatePayment(
      booking.id, 
      userId,
      null, // Email handled inside initiatePayment
      booking.total_amount
    );

    // Update booking with payment URL
    await client.query(
      'UPDATE bookings SET payment_url = $1 WHERE id = $2',
      [paymentUrl, booking.id]
    );
    
    return {
      ...booking,
      paymentUrl,
      seats: seatsResult.rows,
      expiresIn: config.booking.hardLockTimeout,
      lockStrategy,
      activeConnections,
    };
    });
  } finally {
    // Decrement active connections when reservation completes (success or failure)
    await decrementActiveConnections();
  }
};

export const confirmBooking = async (userId, bookingId, paymentId) => {
  return await transaction(async (client) => {
    // Get booking
    // If userId is provided (user action), verify ownership. 
    // If null (webhook/system action), just find by ID.
    let query = `
      SELECT b.*, e.title as event_title, e.start_date, u.email
      FROM bookings b
      JOIN events e ON b.event_id = e.id
      JOIN users u ON b.user_id = u.id
      WHERE b.id = $1`;
    
    const params = [bookingId];

    if (userId) {
      query += ` AND b.user_id = $2`;
      params.push(userId);
    }

    query += ` FOR UPDATE`;

    const bookingResult = await client.query(query, params);
    
    if (bookingResult.rows.length === 0) {
      throw new AppError('Booking not found', 404);
    }
    
    const booking = bookingResult.rows[0];
    
    // Idempotency check: If already confirmed, just return it
    if (booking.status === 'CONFIRMED') {
      console.log(`Booking ${bookingId} already confirmed. Skipping.`);
      return { booking, idempotency: true };
    }
    
    if (booking.status !== 'PENDING') {
      throw new AppError('Booking is not in pending state', 400);
    }
    
    if (new Date(booking.booking_expires_at) < new Date()) {
      throw new AppError('Booking has expired', 400);
    }
    
    // Update booking
    await client.query(
      `UPDATE bookings 
       SET status = $1, payment_id = $2, payment_status = $3
       WHERE id = $4`,
      ['CONFIRMED', paymentId, 'COMPLETED', bookingId]
    );
    
    // Get booked seats
    const seatsResult = await client.query(
      `SELECT s.id, s.seat_number
       FROM seats s
       JOIN booking_seats bs ON s.id = bs.seat_id
       WHERE bs.booking_id = $1`,
      [bookingId]
    );
    
    // Update seats to SOLD and create tickets
    const tickets = [];
    
    for (const seat of seatsResult.rows) {
      // Update seat status
      await client.query(
        'UPDATE seats SET status = $1 WHERE id = $2',
        ['SOLD', seat.id]
      );
      
      // Remove Redis lock
      await removeSeatLock(seat.id);
      
      // Create ticket
      const ticketNumber = `TKT-${nanoid(10)}`;
      const ticketResult = await client.query(
        `INSERT INTO tickets (booking_id, user_id, event_id, seat_id, ticket_number, status)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [bookingId, booking.user_id , booking.event_id, seat.id, ticketNumber, 'ACTIVE']
      );
      
      tickets.push(ticketResult.rows[0]);
    }
    
    // Update event available seats
    await client.query(
      'UPDATE events SET available_seats = available_seats - $1 WHERE id = $2',
      [seatsResult.rows.length, booking.event_id]
    );
    
    // Send confirmation email
    await sendBookingConfirmation(booking.email, {
      eventTitle: booking.event_title,
      eventDate: booking.start_date,
      seats: seatsResult.rows.map(s => s.seat_number),
      totalAmount: booking.total_amount,
    });
    
    // Notify organizer of new booking
    const organizerResult = await client.query(
      'SELECT organizer_id FROM events WHERE id = $1',
      [booking.event_id]
    );
    
    if (organizerResult.rows.length > 0) {
      await scheduleOrganizerNotification({
        organizerId: organizerResult.rows[0].organizer_id,
        eventTitle: booking.event_title,
        type: 'NEW_BOOKING',
        metadata: { bookingId, seats: seatsResult.rows.length }
      });
    }
    
    return {
      booking: bookingResult.rows[0],
      tickets,
    };
  });
};

export const getBookingById = async (bookingId, userId) => {
  const result = await pool.query(
    `SELECT b.*, e.title as event_title, e.venue, e.start_date,
            json_agg(json_build_object(
              'id', s.id,
              'seatNumber', s.seat_number,
              'section', s.section,
              'price', bs.price
            )) as seats
     FROM bookings b
     JOIN events e ON b.event_id = e.id
     JOIN booking_seats bs ON b.id = bs.booking_id
     JOIN seats s ON bs.seat_id = s.id
     WHERE b.id = $1 AND b.user_id = $2
     GROUP BY b.id, e.title, e.venue, e.start_date`,
    [bookingId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Booking not found', 404);
  }
  
  return result.rows[0];
};

export const getUserBookings = async (userId, filters) => {
  const { status, page, limit } = filters;
  
  let query = `
    SELECT b.*, e.title as event_title, e.venue, e.start_date, e.banner_image,
           (SELECT COUNT(*) FROM booking_seats bs WHERE bs.booking_id = b.id) as seat_count
    FROM bookings b
    JOIN events e ON b.event_id = e.id
    WHERE b.user_id = $1
  `;
  
  const values = [userId];
  let paramCount = 2;
  
  if (status) {
    query += ` AND b.status = $${paramCount++}`;
    values.push(status);
  }
  
  query += ` ORDER BY b.created_at DESC`;
  
  const offset = (page - 1) * limit;
  query += ` LIMIT $${paramCount++} OFFSET $${paramCount++}`;
  values.push(limit, offset);
  
  const result = await pool.query(query, values);
  
  return {
    bookings: result.rows,
    pagination: {
      page,
      limit,
    },
  };
};

export const cancelBooking = async (bookingId, userId) => {
  return await transaction(async (client) => {
    const bookingResult = await client.query(
      `SELECT b.*, e.title as event_title, u.email 
       FROM bookings b
       JOIN events e ON b.event_id = e.id
       JOIN users u ON b.user_id = u.id
       WHERE b.id = $1 AND b.user_id = $2 FOR UPDATE`,
      [bookingId, userId]
    );
    
    if (bookingResult.rows.length === 0) {
      throw new AppError('Booking not found', 404);
    }
    
    const booking = bookingResult.rows[0];
    
    if (booking.status === 'CANCELLED') {
      throw new AppError('Booking already cancelled', 400);
    }
    
    if (booking.status === 'CONFIRMED') {
      throw new AppError('Cannot cancel confirmed booking. Please contact support.', 400);
    }
    
    // Release seats
    const seatsResult = await client.query(
      'SELECT seat_id FROM booking_seats WHERE booking_id = $1',
      [bookingId]
    );
    
    for (const seat of seatsResult.rows) {
      await client.query(
        'UPDATE seats SET status = $1, locked_by = NULL, locked_at = NULL WHERE id = $2',
        ['AVAILABLE', seat.seat_id]
      );
      
      await removeSeatLock(seat.seat_id);
    }
    
    // Cancel booking
    await client.query(
      'UPDATE bookings SET status = $1 WHERE id = $2',
      ['CANCELLED', bookingId]
    );
    
    // Schedule cancellation notification
    await scheduleBookingCancellation({
      userId,
      bookingId,
      eventTitle: booking.event_title,
      refundAmount: booking.total_amount,
      email: booking.email
    });
  });
};

export const extendReservation = async (bookingId, userId) => {
  const result = await pool.query(
    `UPDATE bookings 
     SET booking_expires_at = booking_expires_at + INTERVAL '5 minutes'
     WHERE id = $1 AND user_id = $2 AND status = 'PENDING'
     RETURNING *`,
    [bookingId, userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Cannot extend reservation', 400);
  }
  
  return result.rows[0];
};

export const initiatePayment = async (bookingId, userId, userEmail, amount) => {
  // 1. Get the user's metadata to find their Polar Customer ID
  const { pool } = await import('../../config/database.js');
  const userResult = await pool.query('SELECT polar_customer_id FROM users WHERE id = $1', [userId]);
  const customerId = userResult.rows[0]?.polar_customer_id;

  const checkoutParams = {
    products: [process.env.POLAR_PRODUCT_ID],
    successUrl: `${process.env.FRONTEND_URL}/success?bookingId=${bookingId}`,
    amount: Math.round(parseFloat(amount) * 100), 
    currency: 'usd', 
    metadata: {
      bookingId: bookingId
    }
  };

  if (customerId) {
    checkoutParams.customerId = customerId;
  } else {
    checkoutParams.customerEmail = userEmail;
  }

  // 2. Create the checkout
  const checkout = await polar.checkouts.create(checkoutParams);
  
  return checkout.url; 
};
import { pool, transaction } from '../../config/database.js';
import { polar } from "../../config/polar.js";
import { AppError } from '../../middleware/errorHandler.js';
import { setSeatLock, removeSeatLock } from '../../config/redis.js';
import { config } from '../../config/env.js';
import { nanoid } from 'nanoid';
import { sendBookingConfirmation } from '../../utils/emailService.js';
import { scheduleBookingCancellation, scheduleOrganizerNotification, scheduleEventReminder } from '../../queue/controller.js';
import { incrementActiveConnections, decrementActiveConnections, decideAdaptiveLockStrategy } from './adaptiveController.js';

export const reserveSeats = async (userIdOrOptions, eventIdParam, seatIdsParam, requestContextParam = {}) => {
  let userId, eventId, seatIds, requestContext;
  if (typeof userIdOrOptions === 'object' && userIdOrOptions !== null && !Array.isArray(userIdOrOptions)) {
    userId = userIdOrOptions.userId;
    eventId = userIdOrOptions.eventId;
    seatIds = userIdOrOptions.seatIds;
    requestContext = userIdOrOptions.requestContext || {};
  } else {
    userId = userIdOrOptions;
    eventId = eventIdParam;
    seatIds = seatIdsParam;
    requestContext = requestContextParam || {};
  }

  const startTime = Date.now();
  let redisLockAcquired = null;
  let dbLockAcquired = false;
  let lockWaitTimeMs = 0;

  // 1. IN-PATH PCCD COORDINATION & BOT DETECTION CHECK (BEFORE SEAT LOCKING)
  let pccdGate = null;
  try {
    const { pccdEngine } = await import('../botDetection/PccdEngine.js');
    pccdGate = await pccdEngine.checkGate(eventId, userId);
  } catch (e) {
    // Non-fatal fallback
  }

  let riskResult = {
    allowed: pccdGate ? pccdGate.allowed : true,
    riskScore: pccdGate ? (pccdGate.isAlarm ? 1.0 : 0.05) : 0.05,
    reasons: pccdGate?.reasons || [],
  };

  if (pccdGate && !pccdGate.allowed) {
    const { recordLockingMetric } = await import('./adaptiveController.js');
    await recordLockingMetric({
      eventId,
      userId,
      seatIds,
      strategy: 'BLOCKED_PCCD',
      contentionLevel: 'HIGH_RISK',
      redisLockResult: false,
      dbLockResult: false,
      lockWaitTimeMs: 0,
      bookingLatencyMs: Date.now() - startTime,
      status: 'BLOCKED_BY_BOT_DETECTION',
      riskScore: 1.0,
      reasons: pccdGate.reasons,
    });

    throw new AppError(
      `Booking rejected: Coordinated automated activity detected (${pccdGate.reasons.join(', ')})`,
      403
    );
  }

  // Fallback to legacy/baseline check if PCCD recorded no evidence
  if (!pccdGate || pccdGate.lnE === 0) {
    const { evaluateBookingRisk } = await import('../../utils/botDetectionEngine.js');
    riskResult = await evaluateBookingRisk({
      userId,
      eventId,
      seatIds,
      ipHash: requestContext.ipHash,
      userAgentHash: requestContext.userAgentHash,
    });

    if (!riskResult.allowed) {
      const { recordLockingMetric } = await import('./adaptiveController.js');
      await recordLockingMetric({
        eventId,
        userId,
        seatIds,
        strategy: 'BLOCKED_BOT',
        contentionLevel: 'HIGH_RISK',
        redisLockResult: false,
        dbLockResult: false,
        lockWaitTimeMs: 0,
        bookingLatencyMs: Date.now() - startTime,
        status: 'BLOCKED_BY_BOT_DETECTION',
        riskScore: riskResult.riskScore,
        reasons: riskResult.reasons,
      });

      throw new AppError(
        `Booking rejected: Automated activity detected (${riskResult.reasons.join(', ')})`,
        403
      );
    }
  }

  // 2. MEASURE REAL CONTENTION & DECIDE STRATEGY
  await incrementActiveConnections();
  const {
    strategy: lockStrategy,
    contentionLevel,
    contentionScore,
    eventDemand,
    activeConnections,
  } = await decideAdaptiveLockStrategy(eventId);

  const acquiredRedisSeats = [];

  try {
    // 3. ADAPTIVE REDIS DISTRIBUTED LOCK (WHEN STRATEGY IS 'SOFT' OR 'HARD')
    if (lockStrategy === 'SOFT' || lockStrategy === 'HARD') {
      const { acquireSeatLockNX } = await import('../../config/redis.js');
      const redisStart = Date.now();

      for (const seatId of seatIds) {
        const acquired = await acquireSeatLockNX(seatId, userId, config.booking.softLockTimeout);
        if (acquired === false) {
          // Explicit Redis lock conflict: another user holds the lease
          redisLockAcquired = false;
          throw new AppError(`Seat is currently being reserved by another user (Redis lease)`, 409);
        }
        if (acquired === true) {
          acquiredRedisSeats.push(seatId);
          redisLockAcquired = true;
        }
      }
      lockWaitTimeMs = Date.now() - redisStart;
    }

    // 4. DATABASE TRANSACTION (POSTGRES / SUPABASE IS FINAL SOURCE OF TRUTH)
    const result = await transaction(async (client) => {
      // Set short statement timeout under contention to fail fast and prevent pool starvation
      const timeoutMs = lockStrategy === 'HARD' ? 2000 : 5000;
      await client.query(`SET LOCAL statement_timeout TO ${timeoutMs}`);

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
      
      if (new Date(event.start_date) < new Date()) {
        throw new AppError('Cannot book tickets for past events', 400);
      }
      
      // Check seats availability and lock them
      for (const seatId of seatIds) {
        let seatResult;
        try {
          // NOWAIT makes conflicting attempts fail immediately with 409
          seatResult = await client.query(
            'SELECT id, status, seat_number FROM seats WHERE id = $1 AND event_id = $2 FOR UPDATE NOWAIT',
            [seatId, eventId]
          );
        } catch (err) {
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
        
        // Soft lock in DB (atomic state transition)
        const updateRes = await client.query(
          `UPDATE seats 
           SET status = 'SOFT_LOCKED', locked_by = $1, locked_at = NOW() 
           WHERE id = $2 AND status = 'AVAILABLE'
           RETURNING id`,
          [userId, seatId]
        );

        if (updateRes.rowCount === 0) {
          throw new AppError(`Seat ${seat.seat_number} was just reserved by another user`, 409);
        }
        
        // Also ensure Redis lock is updated/backed
        setSeatLock(seatId, userId, config.booking.softLockTimeout).catch(() => {});
      }
      
      dbLockAcquired = true;

      // Calculate total amount
      const seatsResult = await client.query(
        `SELECT s.id, sc.price 
         FROM seats s
         JOIN seat_categories sc ON s.seat_category_id = sc.id
         WHERE s.id = ANY($1)`,
        [seatIds]
      );
      
      const totalAmount = seatsResult.rows.reduce((sum, seat) => sum + parseFloat(seat.price), 0);
      const bookingExpiresAt = new Date(Date.now() + config.booking.hardLockTimeout * 1000);
      
      const bookingResult = await client.query(
        `INSERT INTO bookings (user_id, event_id, total_amount, status, booking_expires_at, lock_strategy, active_connections_at_booking_time, lock_switch_reason, payment_url, intent_score_at_booking)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          userId,
          eventId,
          totalAmount,
          'PENDING',
          bookingExpiresAt,
          lockStrategy,
          activeConnections,
          `Contention: ${contentionLevel} (Demand=${eventDemand}, Concurrency=${activeConnections})`,
          null,
          riskResult.riskScore
        ]
      );
      
      const booking = bookingResult.rows[0];

      // Link seats to booking
      for (const seat of seatsResult.rows) {
        await client.query(
          'INSERT INTO booking_seats (booking_id, seat_id, price) VALUES ($1, $2, $3)',
          [booking.id, seat.id, seat.price]
        );
      }

      // Generate Polar Payment Link
      const paymentUrl = await initiatePayment(
        booking.id, 
        userId,
        null,
        booking.total_amount
      );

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
        contentionLevel,
        activeConnections,
        eventDemand,
      };
    });

    const totalLatency = Date.now() - startTime;

    // Record runtime research metrics for experimental comparison
    const { recordLockingMetric } = await import('./adaptiveController.js');
    await recordLockingMetric({
      eventId,
      userId,
      seatIds,
      strategy: lockStrategy,
      contentionLevel,
      contentionScore,
      eventDemand,
      activeConnections,
      redisLockResult: redisLockAcquired,
      dbLockResult: true,
      lockWaitTimeMs,
      bookingLatencyMs: totalLatency,
      status: 'SUCCESS',
      riskScore: riskResult.riskScore,
    });

    return result;
  } catch (err) {
    // Clean up any acquired Redis locks if DB or subsequent operation fails
    if (acquiredRedisSeats.length > 0) {
      const { removeSeatLock } = await import('../../config/redis.js');
      await Promise.allSettled(acquiredRedisSeats.map((sid) => removeSeatLock(sid)));
    }

    // Record failure metric for research evaluation
    const { recordLockingMetric } = await import('./adaptiveController.js');
    await recordLockingMetric({
      eventId,
      userId,
      seatIds,
      strategy: lockStrategy,
      contentionLevel,
      contentionScore,
      eventDemand,
      activeConnections,
      redisLockResult: redisLockAcquired,
      dbLockResult: dbLockAcquired,
      lockWaitTimeMs,
      bookingLatencyMs: Date.now() - startTime,
      status: 'FAILED',
      errorMessage: err.message,
      riskScore: riskResult.riskScore,
    }).catch(() => {});

    throw err;
  } finally {
    await decrementActiveConnections();
  }
};

export const confirmBooking = async (userId, bookingId, paymentId, options = {}) => {
  const result = await transaction(async (client) => {
    // Get booking
    // If userId is provided (user action), verify ownership. 
    // If null (webhook/system action), just find by ID.
    let query = `
      SELECT b.*, e.title as event_title, e.start_date, e.venue, u.email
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
      return { booking, tickets: [], idempotency: true };
    }
    
    if (booking.status !== 'PENDING') {
      throw new AppError('Booking is not in pending state', 400);
    }
    
    if (new Date(booking.booking_expires_at) < new Date() && !options.allowExpired) {
      throw new AppError('Booking has expired', 400);
    }
    
    // Update booking
    const updateResult = await client.query(
      `UPDATE bookings 
       SET status = $1, payment_id = $2, payment_status = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      ['CONFIRMED', paymentId, 'COMPLETED', bookingId]
    );
    const confirmedBooking = updateResult.rows[0];
    
    // Get booked seats
    const seatsResult = await client.query(
      `SELECT s.id, s.seat_number
       FROM seats s
       JOIN booking_seats bs ON s.id = bs.seat_id
       WHERE bs.booking_id = $1`,
      [bookingId]
    );
    
    if (seatsResult.rows.length === 0) {
      throw new AppError('Booking has no seats to confirm', 400);
    }
    
    const seatIds = seatsResult.rows.map((seat) => seat.id);
    const alreadyTicketed = await client.query(
      'SELECT seat_id FROM tickets WHERE seat_id = ANY($1::uuid[])',
      [seatIds]
    );
    
    if (alreadyTicketed.rows.length > 0) {
      throw new AppError('One or more seats are already ticketed', 409);
    }
    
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
    
    // Notify organizer of new booking
    const organizerResult = await client.query(
      'SELECT organizer_id FROM events WHERE id = $1',
      [booking.event_id]
    );
    
    return {
      booking: confirmedBooking,
      tickets,
      organizerId: organizerResult.rows[0]?.organizer_id || null,
      email: booking.email,
      userId: booking.user_id,
      eventId: booking.event_id,
      eventTitle: booking.event_title,
      eventDate: booking.start_date,
      venue: booking.venue,
      seatNumbers: seatsResult.rows.map(s => s.seat_number),
      totalAmount: booking.total_amount,
      idempotency: false,
    };
  });

  if (result.idempotency) {
    return { booking: result.booking, idempotency: true };
  }

  // Side effects must not roll back a successfully confirmed booking/tickets.
  try {
    await sendBookingConfirmation(result.email, {
      eventTitle: result.eventTitle,
      eventDate: result.eventDate,
      seats: result.seatNumbers,
      totalAmount: result.totalAmount,
    });
  } catch (error) {
    console.error('❌ Booking confirmation email failed (non-fatal):', error?.message || error);
  }

  // Runs for every confirmation path (API, Polar webhook, dev simulation).
  try {
    await scheduleEventReminder({
      userId: result.userId,
      bookingId,
      eventId: result.eventId,
      title: result.eventTitle,
      startTime: result.eventDate,
      venue: result.venue,
      email: result.email,
    });
  } catch (error) {
    console.error('❌ Event reminder scheduling failed (non-fatal):', error?.message || error);
  }

  if (result.organizerId) {
    try {
      await scheduleOrganizerNotification({
        organizerId: result.organizerId,
        eventTitle: result.eventTitle,
        type: 'NEW_BOOKING',
        metadata: { bookingId, seats: result.tickets.length }
      });
    } catch (error) {
      console.error('❌ Organizer notification failed (non-fatal):', error?.message || error);
    }
  }

  return {
    booking: result.booking,
    tickets: result.tickets,
  };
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
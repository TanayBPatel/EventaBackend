import * as bookingsService from './service.js';
import { logAudit } from '../../utils/logger.js';
import { createEvent } from '../events/service.js';
import {scheduleEventReminder} from '../../queue/controller.js'
import { pool } from '../../config/database.js';

const getEventFromBooking = async (bookingId) => {
  const query = `
    SELECT 
      e.id AS event_id,
      e.title,
      e.start_date AS start_time
    FROM bookings b
    JOIN events e ON e.id = b.event_id
    WHERE b.id = $1
  `;

  const { rows } = await pool.query(query, [bookingId]);
  return rows[0];
};
export const reserveSeats = async (req, res, next) => {
  try {
    const { eventId, seatIds } = req.body;
    const userId = req.user.id;
    const userEmail = req.user.email; // Ensure your auth middleware passes email
    
    // Extract IP and UA hashes for in-path bot/scalper behavioral evaluation
    const crypto = await import('crypto');
    const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || 'unknown';
    const userAgent = req.headers['user-agent'] || 'unknown';
    const ipHash = crypto.createHash('sha256').update(String(clientIp)).digest('hex').slice(0, 16);
    const userAgentHash = crypto.createHash('sha256').update(String(userAgent)).digest('hex').slice(0, 16);

    // 1. Create the booking with adaptive locking and bot-gate verification
    const result = await bookingsService.reserveSeats(userId, eventId, seatIds, {
      ipHash,
      userAgentHash,
    });
    
    await logAudit(userId, 'SEATS_RESERVED', 'booking', result.id, { seatIds });
    
    res.status(201).json({
      success: true,
      message: 'Seats reserved. Please complete payment within 10 minutes.',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// CREATE TABLE public.notifications (
//   id uuid NOT NULL DEFAULT uuid_generate_v4(),
//   user_id uuid NOT NULL,
//   title character varying NOT NULL,
//   message text NOT NULL,
//   type character varying NOT NULL,
//   is_read boolean DEFAULT false,
//   metadata jsonb DEFAULT '{}'::jsonb,
//   created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
//   CONSTRAINT notifications_pkey PRIMARY KEY (id),
//   CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
// );

export const confirmBooking = async (req, res, next) => {
  try {
    const { bookingId, paymentId } = req.body;
    const userId = req.user.id;
    
    const result = await bookingsService.confirmBooking(userId, bookingId, paymentId); 
    
    await logAudit(userId, 'BOOKING_CONFIRMED', 'booking', bookingId, { paymentId });
    const data = await getEventFromBooking(bookingId);
    await scheduleEventReminder({
      userId,
      eventId: data.event_id,
      title: data.title,
      startTime: data.startTime,
      email: req.user.email
    });


    res.json({
      success: true,
      message: 'Booking confirmed successfully',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const checkBookingStatus = async (req, res, next) => {
  try {
    const bookingId = req.params.id;
    // We don't restrict this to userId because redirect might happen before auth loads on frontend,
    // or we can just fetch by 
    // ID. Ideally, we should check auth if possible.
    // For now, let's allow fetching status by ID but minimal info.
    
    // Using a service method that doesn't require user ID (system level check) or use existing if user authenticated
    const { pool } = await import('../../config/database.js');
    const result = await pool.query('SELECT status FROM bookings WHERE id = $1', [bookingId]);
    
    if (result.rows.length === 0) {
       return res.status(404).json({ success: false, message: 'Booking not found' });
    }
    
    res.json({
      success: true,
      status: result.rows[0].status
    });
  } catch (error) {
    next(error);
  }
};
export const getBooking = async (req, res, next) => {
  try {
    const booking = await bookingsService.getBookingById(req.params.id, req.user.id);
    const bookingId = req.params.id;
    const userId = req.user.id;
    //for testing ye niche ke 8 lines
     const data = await getEventFromBooking(bookingId);
    await scheduleEventReminder({
      userId,
      eventId: data.event_id,
      title: data.title,
      startTime: data.startTime,
      email: req.user.email
    });
    
    res.json({
      success: true,
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

export const getMyBookings = async (req, res, next) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    
    const result = await bookingsService.getUserBookings(req.user.id, {
      status,
      page: parseInt(page),
      limit: parseInt(limit),
    });
    
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const cancelBooking = async (req, res, next) => {
  try {
    await bookingsService.cancelBooking(req.params.id, req.user.id);
    
    await logAudit(req.user.id, 'BOOKING_CANCELLED', 'booking', req.params.id);
    
    res.json({
      success: true,
      message: 'Booking cancelled successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const extendReservation = async (req, res, next) => {
  try {
    const booking = await bookingsService.extendReservation(req.params.id, req.user.id);
    
    await logAudit(req.user.id, 'RESERVATION_EXTENDED', 'booking', booking.id);
    
    res.json({
      success: true,
      message: 'Reservation extended',
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

export const simulateWebhook = async (req, res, next) => {
  try {
    // Only allow in dev
    if (process.env.NODE_ENV !== 'development') {
       return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    
    const bookingId = req.params.id;
    
    // Auto-extend expiry for dev simulation to prevent 'Booking has expired' errors
    const { pool } = await import('../../config/database.js');
    await pool.query(
      "UPDATE bookings SET booking_expires_at = NOW() + INTERVAL '10 minutes' WHERE id = $1 AND status = 'PENDING'",
      [bookingId]
    );

    // Call confirm booking directly
    const result = await bookingsService.confirmBooking(req.user.id, bookingId, `sim_${Date.now()}`, { allowExpired: true });
    
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

import * as bookingsService from './service.js';
import { logAudit } from '../../utils/logger.js';

export const reserveSeats = async (req, res, next) => {
  try {
    const { eventId, seatIds } = req.body;
    const userId = req.user.id;
    const userEmail = req.user.email; // Ensure your auth middleware passes email
    
    // 1. Create the booking in DB
    const booking = await bookingsService.reserveSeats(userId, eventId, seatIds);
    
    // 2. NEW: Generate the Polar Payment Link
    const paymentUrl = await bookingsService.initiatePayment(
      booking.id, 
      userId,
      userEmail,
      booking.total_amount
    );
    
    await logAudit(userId, 'SEATS_RESERVED', 'booking', booking.id, { seatIds });
    
    res.status(201).json({
      success: true,
      message: 'Seats reserved. Please complete payment within 10 minutes.',
      data: { 
        booking,
        paymentUrl // Send this to the user
      },
    });
  } catch (error) {
    next(error);
  }
};

export const confirmBooking = async (req, res, next) => {
  try {
    const { bookingId, paymentId } = req.body;
    const userId = req.user.id;
    
    const result = await bookingsService.confirmBooking(userId, bookingId, paymentId);
    
    await logAudit(userId, 'BOOKING_CONFIRMED', 'booking', bookingId, { paymentId });
    
    res.json({
      success: true,
      message: 'Booking confirmed successfully',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getBooking = async (req, res, next) => {
  try {
    const booking = await bookingsService.getBookingById(req.params.id, req.user.id);
    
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
    
    res.json({
      success: true,
      message: 'Reservation extended successfully',
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

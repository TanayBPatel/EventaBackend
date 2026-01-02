import { pool } from '../config/database.js';
import { getSeatLock, removeSeatLock } from '../config/redis.js';

const releaseSeat = async () => {
  try {
    console.log('🔄 Running seat release job...');
    
    // Get all soft-locked seats that have expired
    const result = await pool.query(
      `SELECT id, locked_by FROM seats 
       WHERE status = 'SOFT_LOCKED' 
       AND locked_at < NOW() - INTERVAL '30 seconds'`
    );
    
    for (const seat of result.rows) {
      // Check Redis - if lock is gone, release seat
      const redisLock = await getSeatLock(seat.id);
      
      if (!redisLock) {
        await pool.query(
          `UPDATE seats 
           SET status = 'AVAILABLE', locked_by = NULL, locked_at = NULL
           WHERE id = $1`,
          [seat.id]
        );
        console.log(`Released seat ${seat.id}`);
      }
    }
    
    // Get all hard-locked seats from expired bookings
    const expiredBookings = await pool.query(
      `SELECT id FROM bookings 
       WHERE status = 'PENDING' 
       AND booking_expires_at < NOW()`
    );
    
    for (const booking of expiredBookings.rows) {
      // Get seats for this booking
      const seats = await pool.query(
        'SELECT seat_id FROM booking_seats WHERE booking_id = $1',
        [booking.id]
      );
      
      // Release all seats
      for (const seat of seats.rows) {
        await pool.query(
          `UPDATE seats 
           SET status = 'AVAILABLE', locked_by = NULL, locked_at = NULL
           WHERE id = $1`,
          [seat.seat_id]
        );
        
        await removeSeatLock(seat.seat_id);
        console.log(`Released expired seat ${seat.seat_id}`);
      }
      
      // Mark booking as failed
      await pool.query(
        `UPDATE bookings SET status = 'FAILED' WHERE id = $1`,
        [booking.id]
      );
      
      console.log(`Expired booking ${booking.id}`);
    }
    
    console.log('✅ Seat release job completed');
  } catch (error) {
    console.error('❌ Seat release job error:', error);
  }
};

// Run every 10 seconds
setInterval(releaseSeat, 10000);

// Run immediately on start
releaseSeat();

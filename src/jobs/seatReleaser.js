import { pool } from '../config/database.js';
import { getSeatLock, removeSeatLock } from '../config/redis.js';

const releaseSeat = async () => {
  try {
    // console.log('🔄 Running seat release job...');
    
    // Get all soft-locked seats that have expired
    // BUT exclude seats that are part of an active (non-expired) PENDING booking
    const result = await pool.query(
      `SELECT s.id, s.locked_by 
       FROM seats s
       WHERE s.status = 'SOFT_LOCKED' 
       AND s.locked_at < NOW() - INTERVAL '30 seconds'
       AND NOT EXISTS (
         SELECT 1 FROM booking_seats bs
         JOIN bookings b ON bs.booking_id = b.id
         WHERE bs.seat_id = s.id
         AND b.status = 'PENDING'
         AND b.booking_expires_at > NOW()
       )`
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
    
    // console.log('✅ Seat release job completed');
  } catch (error) {
    console.error('❌ Seat release job error:', error);
  }
};

// Run every 10 seconds
setInterval(releaseSeat, 10000);

// Run immediately on start
releaseSeat();

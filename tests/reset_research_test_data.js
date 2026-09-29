import { pool } from '../src/config/database.js';
import redis from '../src/config/redis.js';
import { RESEARCH_EVENT_PREFIX } from './seed_research_test_data.js';

export async function resetResearchTestData() {
  console.log('🧹 Cleaning/Resetting research test fixtures in Supabase & Redis...');
  try {
    // 1. Find all research test events
    const eventRes = await pool.query(
      `SELECT id, title FROM events WHERE title LIKE $1`,
      [`${RESEARCH_EVENT_PREFIX}%`]
    );

    if (eventRes.rows.length === 0) {
      console.log('No research test events found.');
      return;
    }

    for (const ev of eventRes.rows) {
      console.log(`Resetting event: "${ev.title}" (${ev.id})`);
      
      // Delete associated booking_seats and bookings for this test event
      await pool.query(
        `DELETE FROM booking_seats WHERE booking_id IN (SELECT id FROM bookings WHERE event_id = $1)`,
        [ev.id]
      );
      await pool.query(`DELETE FROM bookings WHERE event_id = $1`, [ev.id]);

      // Reset seats status to AVAILABLE
      await pool.query(
        `UPDATE seats SET status = 'AVAILABLE', locked_by = NULL, locked_at = NULL WHERE event_id = $1`,
        [ev.id]
      );
    }

    // Clean Redis contention keys
    if (redis.status === 'ready') {
      const keys = await redis.keys('contention:event:*');
      if (keys.length > 0) await redis.del(...keys);
      await redis.del('booking:active_connections');
      console.log('✅ Redis contention keys cleared.');
    }

    console.log('✅ Research test data successfully reset to clean baseline.');
  } catch (err) {
    console.error('Failed to reset research test data:', err);
    throw err;
  }
}

if (process.argv[1]?.endsWith('reset_research_test_data.js')) {
  resetResearchTestData()
    .then(async () => {
      await pool.end();
      await redis.quit();
      process.exit(0);
    })
    .catch(async () => {
      await pool.end();
      await redis.quit();
      process.exit(1);
    });
}

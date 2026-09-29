/**
 * Research Bot Demo Reset Script
 * Safely cleans up ONLY the dedicated research demo fixture.
 * Preserves all existing Supabase development data, other events, and real users.
 * 
 * Usage: node scripts/reset_bot_research_demo.js
 */

import { pool } from '../src/config/database.js';
import redis from '../src/config/redis.js';

const DEMO_EVENT_TITLE = 'RESEARCH DEMO — Mumbai Tech Summit 2026';
const DEMO_EMAIL_DOMAIN = '@eventa.test';

async function resetDemoFixture() {
  console.log('🧹 Resetting Research Demo Fixture...\n');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Find demo event
    const eventRes = await client.query(
      `SELECT id, title FROM events WHERE title = $1`,
      [DEMO_EVENT_TITLE]
    );
    const eventIds = eventRes.rows.map(r => r.id);

    // 2. Find demo users
    const userRes = await client.query(
      `SELECT id, email, name FROM users WHERE email LIKE $1`,
      [`%${DEMO_EMAIL_DOMAIN}`]
    );
    const userIds = userRes.rows.map(r => r.id);

    console.log(`Found ${eventIds.length} demo event(s) and ${userIds.length} demo user(s).`);

    // 3. Delete tickets for demo users or demo events
    if (userIds.length > 0 || eventIds.length > 0) {
      const ticketDel = await client.query(
        `DELETE FROM tickets WHERE user_id = ANY($1) OR event_id = ANY($2)`,
        [userIds, eventIds]
      );
      console.log(`🗑️ Deleted ${ticketDel.rowCount} demo tickets.`);

      // 4. Delete bookings for demo users or demo events
      const bookingDel = await client.query(
        `DELETE FROM bookings WHERE user_id = ANY($1) OR event_id = ANY($2)`,
        [userIds, eventIds]
      );
      console.log(`🗑️ Deleted ${bookingDel.rowCount} demo bookings.`);

      // 5. Delete telemetry for demo users or demo events
      const telemDel = await client.query(
        `DELETE FROM user_activity_telemetry 
         WHERE user_id = ANY($1) OR event_id = ANY($2) OR ip_hash = 'ip_scalper_cluster_alpha_99'`,
        [userIds, eventIds]
      );
      console.log(`🗑️ Deleted ${telemDel.rowCount} demo telemetry records.`);
    }

    // 6. Delete seats & seat categories for demo event
    if (eventIds.length > 0) {
      const seatsDel = await client.query(
        `DELETE FROM seats WHERE event_id = ANY($1)`,
        [eventIds]
      );
      console.log(`🗑️ Deleted ${seatsDel.rowCount} demo seats.`);

      const catDel = await client.query(
        `DELETE FROM seat_categories WHERE event_id = ANY($1)`,
        [eventIds]
      );
      console.log(`🗑️ Deleted ${catDel.rowCount} demo seat categories.`);

      // 7. Delete demo event
      const evDel = await client.query(
        `DELETE FROM events WHERE id = ANY($1)`,
        [eventIds]
      );
      console.log(`🗑️ Deleted ${evDel.rowCount} demo events.`);
    }

    // 8. Delete demo users
    if (userIds.length > 0) {
      const uDel = await client.query(
        `DELETE FROM users WHERE id = ANY($1)`,
        [userIds]
      );
      console.log(`🗑️ Deleted ${uDel.rowCount} demo user accounts.`);
    }

    // 9. Clean Redis contention keys for demo event
    if (eventIds.length > 0 && redis.status === 'ready') {
      for (const eid of eventIds) {
        await redis.del(`contention:event:${eid}`);
      }
    }

    await client.query('COMMIT');
    console.log('\n✅ Demo fixture reset successfully! Normal development data is untouched.\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Reset failed:', err?.message || err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    if (redis.status === 'ready') await redis.quit();
    process.exit(process.exitCode || 0);
  }
}

resetDemoFixture();

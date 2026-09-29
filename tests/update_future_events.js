import { pool } from '../src/config/database.js';

async function updateFutureEvents() {
  console.log('🔄 Checking events in Supabase...');
  
  // Select 50 non-research events to advance into the future (October-December 2026)
  const nonResearchEvents = await pool.query(`
    SELECT id, title, start_date, end_date
    FROM events
    WHERE title NOT LIKE 'RESEARCH TEST%'
    ORDER BY id ASC
    LIMIT 50
  `);

  console.log(`Found ${nonResearchEvents.rows.length} demo events to schedule into future.`);

  const baseDate = new Date('2026-10-05T10:00:00.000Z'); // Starts Oct 5, 2026

  for (let i = 0; i < nonResearchEvents.rows.length; i++) {
    const event = nonResearchEvents.rows[i];
    // Spread events across 60 days
    const eventStart = new Date(baseDate.getTime() + i * 24 * 3600 * 1000 + (i % 6) * 3600 * 1000);
    const eventEnd = new Date(eventStart.getTime() + 4 * 3600 * 1000); // 4 hour duration

    await pool.query(
      `UPDATE events
       SET start_date = $1, end_date = $2, status = 'PUBLISHED'
       WHERE id = $3`,
      [eventStart.toISOString(), eventEnd.toISOString(), event.id]
    );
  }

  // Ensure seats for these future events have AVAILABLE status if not booked
  await pool.query(`
    UPDATE seats s
    SET status = 'AVAILABLE', locked_by = NULL, locked_at = NULL
    WHERE s.event_id IN (
      SELECT id FROM events WHERE start_date > NOW() AND title NOT LIKE 'RESEARCH TEST%'
    ) AND s.id NOT IN (
      SELECT seat_id FROM tickets WHERE status IN ('ACTIVE', 'LOCKED', 'USED')
    )
  `);

  // Recalculate available_seats counter on events
  await pool.query(`
    UPDATE events e
    SET available_seats = (
      SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'AVAILABLE'
    )
    WHERE start_date > NOW()
  `);

  const summary = await pool.query(`
    SELECT 
      count(CASE WHEN start_date > NOW() THEN 1 END) as future_events,
      count(CASE WHEN start_date <= NOW() THEN 1 END) as past_events,
      count(*) as total_events
    FROM events
  `);

  console.log('📊 Event Schedule Summary:', summary.rows[0]);
  process.exit(0);
}

updateFutureEvents().catch(err => {
  console.error('Error updating future events:', err);
  process.exit(1);
});

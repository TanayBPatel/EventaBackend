import { pool } from '../src/config/database.js';

export const RESEARCH_EVENT_PREFIX = 'RESEARCH TEST - CONTENTION';

/**
 * Seeds a dedicated future research event with fresh available seats
 * using existing Supabase PostgreSQL schema and conventions.
 */
export async function seedResearchTestData() {
  console.log('🌱 Seeding fresh research test event & seats in Supabase...');

  // 1. Fetch cities, categories, and an organizer
  const [cityRes, catRes, orgRes] = await Promise.all([
    pool.query(`SELECT id FROM cities WHERE is_active = true LIMIT 1`),
    pool.query(`SELECT id FROM categories LIMIT 1`),
    pool.query(`SELECT id FROM users WHERE role = 'ORGANIZER' LIMIT 1`),
  ]);

  if (cityRes.rows.length === 0 || catRes.rows.length === 0) {
    throw new Error('Missing active cities or categories in database');
  }

  const cityId = cityRes.rows[0].id;
  const categoryId = catRes.rows[0].id;
  const organizerId = orgRes.rows[0]?.id || null;

  // 2. Check if a dedicated research test event already exists
  const existing = await pool.query(
    `SELECT id, title, start_date FROM events 
     WHERE title LIKE $1 AND status = 'PUBLISHED' 
     ORDER BY created_at DESC LIMIT 1`,
    [`${RESEARCH_EVENT_PREFIX}%`]
  );

  let eventId;
  let eventTitle;
  const futureStartDate = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(); // 72 hours in future
  const futureEndDate = new Date(Date.now() + 76 * 60 * 60 * 1000).toISOString();

  if (existing.rows.length > 0) {
    eventId = existing.rows[0].id;
    eventTitle = existing.rows[0].title;
    console.log(`♻️ Reusing existing research test event: "${eventTitle}" (${eventId})`);

    // Reset its date to 72 hours in future and status to PUBLISHED
    await pool.query(
      `UPDATE events 
       SET start_date = $1, end_date = $2, status = 'PUBLISHED' 
       WHERE id = $3`,
      [futureStartDate, futureEndDate, eventId]
    );

    // Ensure seat category exists
    let catRes = await pool.query(
      `SELECT id FROM seat_categories WHERE event_id = $1 LIMIT 1`,
      [eventId]
    );
    let seatCategoryId;
    if (catRes.rows.length === 0) {
      const newCat = await pool.query(
        `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
         VALUES ($1, 'General Research', 50.00, 50, 50)
         RETURNING id`,
        [eventId]
      );
      seatCategoryId = newCat.rows[0].id;
    } else {
      seatCategoryId = catRes.rows[0].id;
    }

    // Check count of existing seats
    const countRes = await pool.query(
      `SELECT count(*)::int as c FROM seats WHERE event_id = $1`,
      [eventId]
    );

    if (countRes.rows[0].c < 50) {
      const seatQueries = [];
      for (let i = 1; i <= 50; i++) {
        seatQueries.push(
          pool.query(
            `INSERT INTO seats (event_id, seat_category_id, seat_number, section, status)
             VALUES ($1, $2, $3, 'RESEARCH', 'AVAILABLE')
             ON CONFLICT DO NOTHING`,
            [eventId, seatCategoryId, `RS-${i}`]
          )
        );
      }
      await Promise.all(seatQueries);
    } else {
      // Reset all seats to AVAILABLE
      await pool.query(
        `UPDATE seats 
         SET status = 'AVAILABLE', locked_by = NULL, locked_at = NULL 
         WHERE event_id = $1`,
        [eventId]
      );
    }
  } else {
    // 3. Create fresh event
    eventTitle = `${RESEARCH_EVENT_PREFIX} - ${Date.now()}`;
    const insertEvent = await pool.query(
      `INSERT INTO events (
        title, description, category_id, city_id, organizer_id, 
        start_date, end_date, status, popularity, venue, total_seats, available_seats
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id, title, start_date, venue`,
      [
        eventTitle,
        'Dedicated event for concurrency, bot detection, and adaptive locking research experiments.',
        categoryId,
        cityId,
        organizerId,
        futureStartDate,
        futureEndDate,
        'PUBLISHED',
        100,
        'Research Innovation Arena, Mumbai',
        50,
        50,
      ]
    );

    eventId = insertEvent.rows[0].id;
    console.log(`✨ Created new research event: "${eventTitle}" (${eventId})`);

    // Create seat category
    const catInsert = await pool.query(
      `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
       VALUES ($1, 'General Research', 50.00, 50, 50)
       RETURNING id`,
      [eventId]
    );
    const seatCategoryId = catInsert.rows[0].id;

    // Create 50 seats
    const seatQueries = [];
    for (let i = 1; i <= 50; i++) {
      seatQueries.push(
        pool.query(
          `INSERT INTO seats (event_id, seat_category_id, seat_number, section, status)
           VALUES ($1, $2, $3, 'RESEARCH', 'AVAILABLE')
           ON CONFLICT DO NOTHING`,
          [eventId, seatCategoryId, `RS-${i}`]
        )
      );
    }
    await Promise.all(seatQueries);
  }

  // Fetch created seats
  const seatsRes = await pool.query(
    `SELECT s.id, s.seat_number, s.status, sc.price 
     FROM seats s
     JOIN seat_categories sc ON s.seat_category_id = sc.id
     WHERE s.event_id = $1 
     ORDER BY s.seat_number ASC`,
    [eventId]
  );

  console.log(`\n📋 Research Test Fixture Ready:`);
  console.log(`   - Event ID:    ${eventId}`);
  console.log(`   - Event Title: ${eventTitle}`);
  console.log(`   - Start Date:  ${futureStartDate} (Safely +72h in future)`);
  console.log(`   - Venue:       Research Innovation Arena, Mumbai`);
  console.log(`   - Available Seats: ${seatsRes.rows.length}`);
  console.log(`   - Sample Seat IDs: ${seatsRes.rows.slice(0, 3).map(s => `${s.seat_number} (${s.id})`).join(', ')}\n`);

  return {
    eventId,
    eventTitle,
    startDate: futureStartDate,
    seats: seatsRes.rows,
  };
}

// Standalone execution
if (process.argv[1]?.endsWith('seed_research_test_data.js')) {
  seedResearchTestData()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed to seed research test data:', err);
      process.exit(1);
    });
}

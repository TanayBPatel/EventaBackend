import { pool } from '../src/config/database.js';

async function verify() {
  console.log('=== VERIFYING DATABASE STATE ===\n');

  // 1. Event
  const ev = await pool.query("SELECT id, title, start_date, total_seats, available_seats, status FROM events WHERE title LIKE '%RESEARCH DEMO%'");
  console.log('1. RESEARCH EVENT:');
  console.table(ev.rows);

  if (ev.rows.length === 0) {
    console.log('No research event found.');
    await pool.end();
    return;
  }

  // 2. Users
  const users = await pool.query("SELECT id, name, email, role, is_flagged_bot, intent_score FROM users WHERE email LIKE '%@eventa.test' ORDER BY is_flagged_bot, name");
  console.log('\n2. DEMO USERS:');
  console.table(users.rows);

  // 3. Telemetry count by action and user
  const telemSummary = await pool.query(`
    SELECT t.action_type, COUNT(*)::int as count 
    FROM user_activity_telemetry t
    JOIN users u ON t.user_id = u.id
    WHERE u.email LIKE '%@eventa.test'
    GROUP BY t.action_type
  `);
  console.log('\n3. TELEMETRY BY ACTION:');
  console.table(telemSummary.rows);

  const telemPerUser = await pool.query(`
    SELECT u.name, u.email, t.ip_hash, COUNT(*)::int as action_count
    FROM user_activity_telemetry t
    JOIN users u ON t.user_id = u.id
    WHERE u.email LIKE '%@eventa.test'
    GROUP BY u.name, u.email, t.ip_hash
    ORDER BY u.name
  `);
  console.log('\n4. TELEMETRY PER USER:');
  console.table(telemPerUser.rows);

  // 4. Bookings
  const bookings = await pool.query(`
    SELECT b.id, u.name, b.status, b.total_amount, b.intent_score_at_booking, b.created_at
    FROM bookings b
    JOIN users u ON b.user_id = u.id
    WHERE u.email LIKE '%@eventa.test'
    ORDER BY b.created_at
  `);
  console.log('\n5. BOOKINGS:');
  console.table(bookings.rows);

  // 5. Tickets
  const tickets = await pool.query(`
    SELECT t.id, s.seat_number, t.ticket_number, t.status, u.name as ticket_holder
    FROM tickets t
    JOIN users u ON t.user_id = u.id
    LEFT JOIN seats s ON t.seat_id = s.id
    WHERE u.email LIKE '%@eventa.test'
    ORDER BY s.seat_number
  `);
  console.log('\n6. TICKETS ISSUED:');
  console.table(tickets.rows);

  // 6. Seats targeted / available
  const seats = await pool.query(`
    SELECT section, status, COUNT(*)::int as count
    FROM seats
    WHERE event_id = $1
    GROUP BY section, status
    ORDER BY section, status
  `, [ev.rows[0].id]);
  console.log('\n7. SEATS STATUS:');
  console.table(seats.rows);

  await pool.end();
  process.exit(0);
}

verify().catch((err) => {
  console.error(err);
  process.exit(1);
});

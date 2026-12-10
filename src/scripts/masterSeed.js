import bcrypt from 'bcrypt';
import { execSync } from 'child_process';
import { pool } from '../config/database.js';
import { generateSharedSecretSeed } from '../utils/totpGenerator.js';
import { DEMO_ACCOUNTS, getSeedPassword, printSeedCredentials } from './seedAccounts.js';

const SALT_ROUNDS = 10;

// Demo accounts on the reserved .test TLD; password from SEED_USER_PASSWORD.
const SEED_USERS = [DEMO_ACCOUNTS.user, DEMO_ACCOUNTS.organizer, DEMO_ACCOUNTS.admin];

async function ensureColumns() {
  const queries = [
    `ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS metadata JSONB`,
    `ALTER TABLE IF EXISTS tickets ADD COLUMN IF NOT EXISTS shared_secret_seed VARCHAR(32)`,
    `ALTER TABLE IF EXISTS bookings ADD COLUMN IF NOT EXISTS lock_strategy VARCHAR(20)`,
    `ALTER TABLE IF EXISTS bookings ADD COLUMN IF NOT EXISTS active_connections_at_booking_time INT`,
    `ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS is_flagged_bot BOOLEAN DEFAULT FALSE`,
    `ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS intent_score NUMERIC(6,4)`,
    `CREATE TABLE IF NOT EXISTS seat_categories (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT UNIQUE, created_at TIMESTAMP DEFAULT NOW())`,
    `CREATE TABLE IF NOT EXISTS user_activity_telemetry (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, event_id UUID, action_type VARCHAR(50), click_timestamp BIGINT, session_id UUID, ip_hash VARCHAR(64), user_agent_hash VARCHAR(64), metadata JSONB, created_at TIMESTAMP DEFAULT NOW())`,
  ];

  for (const q of queries) {
    try {
      await pool.query(q);
    } catch (err) {
      console.warn('Schema ensure failed (non-fatal):', err?.message || err);
    }
  }
}

async function insertIfNotExists(table, uniqueCol, rows) {
  for (const r of rows) {
    const exists = await pool.query(`SELECT 1 FROM ${table} WHERE ${uniqueCol} = $1 LIMIT 1`, [r[uniqueCol]]);
    if (exists.rows.length === 0) {
      const cols = Object.keys(r).join(', ');
      const vals = Object.values(r);
      const params = vals.map((_, i) => `$${i + 1}`).join(', ');
      await pool.query(`INSERT INTO ${table} (${cols}) VALUES (${params})`, vals);
    }
  }
}

async function seedCitiesAndCategories() {
  const cities = ['Mumbai','Delhi','Bangalore','Chennai','Kolkata','Hyderabad','Pune'];
  const categories = ['Concert','Sports','Tech','Comedy','Workshop','Festival','Conference'];

  await insertIfNotExists('cities', 'name', cities.map(name => ({ name, slug: name.toLowerCase().replace(/\s+/g,'-') })));
  await insertIfNotExists('categories', 'name', categories.map(name => ({ name, slug: name.toLowerCase().replace(/\s+/g,'-') })));

  // seat_categories created per-event during event creation
}

async function createUsers() {
  const users = SEED_USERS;
  const { password: seedPassword } = getSeedPassword();
  // detect password column
  const colsRes = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='users'");
  const cols = colsRes.rows.map(r => r.column_name);
  const pwCol = cols.includes('password_hash') ? 'password_hash' : (cols.includes('password') ? 'password' : null);
  const nameCol = cols.includes('name') ? 'name' : null;
  const metaCol = cols.includes('metadata') ? 'metadata' : null;

  for (const u of users) {
    const exists = await pool.query('SELECT id FROM users WHERE email=$1', [u.email]);
    if (exists.rows.length > 0) continue;
    const hash = await bcrypt.hash(seedPassword, SALT_ROUNDS);

    const insertCols = ['email', pwCol || 'password_hash', nameCol || 'name', 'role', metaCol || 'metadata'].filter(Boolean);
    const values = [u.email, hash, u.name, u.role, { seeded: true }];
    const params = values.map((_,i)=>`$${i+1}`).join(',');

    await pool.query(`INSERT INTO users (${insertCols.join(',')}) VALUES (${params})`, values);
  }

  const res = await pool.query('SELECT id, email, role FROM users WHERE email = ANY($1::text[])', [SEED_USERS.map(u => u.email)]);
  const map = {};
  for (const r of res.rows) map[r.role] = r;
  return map;
}

async function createEventsAndSeats() {
  // fetch city ids and category ids
  const cities = (await pool.query('SELECT id FROM cities LIMIT 7')).rows.map(r=>r.id);
  const categories = (await pool.query('SELECT id FROM categories LIMIT 7')).rows.map(r=>r.id);
  await pool.query('SELECT id, name FROM seat_categories');

  const events = [];
  const now = Date.now();
  const orgRes = await pool.query("SELECT id FROM users WHERE role='ORGANIZER' LIMIT 1");
  const organizerId = orgRes.rows[0]?.id || null;
  for (let i=0;i<10;i++) {
    const title = ['Concert','Tech Conf','Sports Match','Comedy Night','Workshop'][i%5] + ' ' + (i+1);
    const cityId = cities[i%cities.length];
    const categoryId = categories[i%categories.length];
    const startDate = new Date(now + (i+1)*24*60*60*1000).toISOString();
    const status = i<2 ? 'DRAFT' : 'PUBLISHED';

    const venue = `${title} Hall`;
    const totalSeats = 100;
    const availableSeats = totalSeats;
    const inserted = await pool.query(
      `INSERT INTO events (title, description, category_id, city_id, organizer_id, start_date, end_date, status, popularity, venue, total_seats, available_seats)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [title, title + ' description', categoryId, cityId, organizerId, startDate, new Date(Date.now()+ (i+1)*25*60*60*1000).toISOString(), status, Math.floor(Math.random()*1000), venue, totalSeats, availableSeats]
    );
    const eventId = inserted.rows[0].id;
    events.push(eventId);

    // create seat_categories for this event (some schemas require event_id not null)
    const vipRes = await pool.query(`INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [eventId, 'VIP', 200, 10, 10]);
    const earlyRes = await pool.query(`INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [eventId, 'Early Bird', 100, 20, 20]);
    const genRes = await pool.query(`INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [eventId, 'General', 50, 70, 70]);
    const vipId = vipRes.rows[0].id;
    const earlyId = earlyRes.rows[0].id;
    const genId = genRes.rows[0].id;

    // create seat entries: VIP 10, Early Bird 20, General 70
    const seats = [];
    let seatNumber = 1;
    for (let s=0;s<10;s++) seats.push({eventId, seat_category_id: vipId, seat_number: `V-${seatNumber++}`, section: 'VIP', status: 'AVAILABLE', price: 200.0});
    for (let s=0;s<20;s++) seats.push({eventId, seat_category_id: earlyId, seat_number: `E-${seatNumber++}`, section: 'EARLY', status: 'AVAILABLE', price: 100.0});
    for (let s=0;s<70;s++) seats.push({eventId, seat_category_id: genId, seat_number: `G-${seatNumber++}`, section: 'GEN', status: 'AVAILABLE', price: 50.0});

    for (const seat of seats) {
      try {
        await pool.query(
          `INSERT INTO seats (event_id, seat_category_id, seat_number, section, status, price) VALUES ($1,$2,$3,$4,$5,$6)`,
          [seat.eventId, seat.seat_category_id, seat.seat_number, seat.section, seat.status, seat.price]
        );
      } catch (err) {
        // non-fatal
      }
    }
  }

  return events;
}

async function createBookingsAndTickets(usersMap, eventIds) {
  const userRows = (await pool.query('SELECT id FROM users LIMIT 10')).rows.map(r=>r.id);
  for (let i=0;i<30;i++) {
    try {
      const userId = userRows[i % userRows.length];
      const eventId = eventIds[i % eventIds.length];
      const status = i%5===0 ? 'CANCELLED' : i%7===0 ? 'PENDING' : 'CONFIRMED';
      const amount = 100 + Math.floor(Math.random()*200);
      const bookingRes = await pool.query(
        `INSERT INTO bookings (user_id, event_id, total_amount, status, booking_expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [userId, eventId, amount, status, new Date(Date.now()+3600*1000).toISOString()]
      );
      const bookingId = bookingRes.rows[0].id;

      const seatsRes = await pool.query('SELECT id FROM seats WHERE event_id=$1 LIMIT 2',[eventId]);
      for (const s of seatsRes.rows) {
        try {
          await pool.query('INSERT INTO booking_seats (booking_id, seat_id) VALUES ($1,$2)',[bookingId,s.id]);
        } catch (err) {
          // non-fatal
        }
      }

      if (status === 'CONFIRMED' && seatsRes.rows.length > 0) {
        const ticketNum = `TKT-${Math.random().toString(36).substring(2,9).toUpperCase()}`;
        const shared = generateSharedSecretSeed();
        await pool.query(
          `INSERT INTO tickets (user_id, booking_id, event_id, seat_id, ticket_number, status, qr_payload, shared_secret_seed)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [userId, bookingId, eventId, seatsRes.rows[0].id, ticketNum, 'ACTIVE', 'seeded-token-'+ticketNum, shared]
        );
      }
    } catch (err) {
      console.warn('Booking creation error (non-fatal):', err?.message);
    }
  }
}

async function main() {
  console.log('Seeding master data...');
  getSeedPassword(); // fail fast if SEED_USER_PASSWORD is too short
  await ensureColumns();
  await seedCitiesAndCategories();
  const users = await createUsers();
  const events = await createEventsAndSeats();
  await createBookingsAndTickets(users, events);

  console.log('Running telemetry seed (seedResearchData)...');
  try {
    execSync('npm run seed:research', { stdio: 'inherit' });
  } catch (err) {
    console.error('Telemetry seeding failed:', err?.message || err);
  }

  console.log('Master seed completed.');
  printSeedCredentials(SEED_USERS, getSeedPassword());
  process.exit(0);
}

main().catch(err=>{console.error(err); process.exit(1);});

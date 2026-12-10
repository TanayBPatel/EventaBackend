import pg from 'pg';
import bcrypt from 'bcrypt';
import dotenv from 'dotenv';
import { nanoid } from 'nanoid';
import { DEMO_ACCOUNTS, getSeedPassword, printSeedCredentials } from './seedAccounts.js';

dotenv.config();

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const randomElement = (arr) => arr[Math.floor(Math.random() * arr.length)];
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

async function seed() {
  console.log('🚀 Starting deep comprehensive seed...');
  const seedPassword = getSeedPassword(); // validate before touching the database
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    console.log('🧹 Clearing old data...');
    // Some older databases have extra tables (qr_validation_log,
    // search_rank_overrides) that the schema in src/database/schema.sql does
    // not create; truncate only the ones that exist so a fresh DB works too.
    const seedTables = [
      'audit_logs', 'booking_seats', 'marketplace_listings',
      'qr_validation_log', 'search_rank_overrides', 'ticket_transfers',
      'tickets', 'seats', 'seat_categories', 'user_activity_telemetry',
      'user_activities', 'wallet_transactions', 'wallets', 'bookings',
      'events', 'cities', 'categories', 'session', 'account',
      'verification', 'users',
    ];
    const { rows: existing } = await client.query(
      `SELECT t AS name FROM unnest($1::text[]) AS t WHERE to_regclass('public.' || t) IS NOT NULL`,
      [seedTables]
    );
    await client.query(
      `TRUNCATE TABLE ${existing.map((r) => `public."${r.name}"`).join(', ')} CASCADE;`
    );

    // Named demo accounts use SEED_USER_PASSWORD (default: a clearly-demo value);
    // generated bulk users get a throwaway password.
    const hashedPwNormal = await bcrypt.hash(seedPassword.password, 10);
    const hashedPwLegacy = await bcrypt.hash('password123', 10);

    // 1. Cities (20+)
    console.log('🏙️ Seeding 20+ cities...');
    const cityNames = [
      'Mumbai', 'Delhi', 'Bangalore', 'Hyderabad', 'Ahmedabad', 'Chennai', 'Kolkata', 'Surat', 
      'Pune', 'Jaipur', 'Lucknow', 'Kanpur', 'Nagpur', 'Indore', 'Thane', 'Bhopal', 
      'Visakhapatnam', 'Pimpri-Chinchwad', 'Patna', 'Vadodara', 'Ghaziabad', 'Ludhiana', 'Agra'
    ];
    for (const name of cityNames) {
      await client.query('INSERT INTO public.cities (name, state, country) VALUES ($1, $2, $3)', [name, 'Various', 'India']);
    }
    const cityRes = await client.query('SELECT id, name FROM public.cities');
    const cities = cityRes.rows;

    // 2. Categories (10+)
    console.log('🎭 Seeding 10+ categories...');
    const categoryData = [
      ['Music Concert', 'music-concert', 'music'],
      ['Tech Conference', 'tech-conference', 'cpu'],
      ['Sports Match', 'sports-match', 'trophy'],
      ['Art Gallery', 'art-gallery', 'palette'],
      ['Comedy Show', 'comedy-show', 'laugh'],
      ['Theater Play', 'theater-play', 'clapperboard'],
      ['Workshop', 'workshop', 'wrench'],
      ['Food Festival', 'food-festival', 'utensils'],
      ['Startup Pitch', 'startup-pitch', 'rocket'],
      ['Gaming Tournament', 'gaming-tournament', 'gamepad'],
      ['Yoga Retreat', 'yoga-retreat', 'flower']
    ];
    for (const [name, slug, icon] of categoryData) {
      await client.query('INSERT INTO public.categories (name, slug, icon) VALUES ($1, $2, $3)', [name, slug, icon]);
    }
    const catRes = await client.query('SELECT id, name FROM public.categories');
    const categories = catRes.rows;

    // 3. Users (Requested + Random = 20+)
    console.log('👤 Seeding 20+ users...');
    const specificUsers = [
      { ...DEMO_ACCOUNTS.admin, balance: 1000000, demo: true },
      { ...DEMO_ACCOUNTS.user, balance: 50000, demo: true },
      { email: 'demo.user2@eventa.test', name: 'Demo User 2', role: 'USER', balance: 50000, demo: true },
      { ...DEMO_ACCOUNTS.organizer, balance: 100000, demo: true },
      { email: 'active.buyer@eventa.test', name: 'Active Buyer', role: 'USER', balance: 10000, demo: true }
    ];

    const allUsers = [...specificUsers];
    for (let i = 1; i <= 15; i++) {
      allUsers.push({
        email: `user${i}@example.com`,
        name: `Test User ${i}`,
        role: i % 5 === 0 ? 'ORGANIZER' : 'USER',
        balance: randomInt(0, 5000)
      });
    }

    const userIds = [];
    for (const u of allUsers) {
      const res = await client.query(`
        INSERT INTO public.users (email, password, name, role, email_verified)
        VALUES ($1, $2, $3, $4, true)
        RETURNING id;
      `, [u.email, u.demo ? hashedPwNormal : hashedPwLegacy, u.name, u.role]);
      
      const uid = res.rows[0].id;
      userIds.push(uid);

      // Create Account for Better Auth (Credential Provider)
      const now = new Date();
      await client.query(`
        INSERT INTO public.account (id, account_id, provider_id, user_id, password, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [nanoid(), u.email, 'credential', uid, u.demo ? hashedPwNormal : hashedPwLegacy, now, now]);

      const walletRes = await client.query(`
        INSERT INTO public.wallets (user_id, balance, currency)
        VALUES ($1, $2, 'INR') RETURNING id;
      `, [uid, u.balance]);

      if (u.balance > 0) {
        await client.query(`
          INSERT INTO public.wallet_transactions (wallet_id, amount, type, reason)
          VALUES ($1, $2, 'CREDIT', 'Genesis balance')
        `, [walletRes.rows[0].id, u.balance]);
      }
    }

    const organizers = (await client.query("SELECT id FROM users WHERE role = 'ORGANIZER'")).rows.map(r => r.id);
    const regularUsers = (await client.query("SELECT id FROM users WHERE role = 'USER'")).rows.map(r => r.id);

    // 4. Events (20+)
    console.log('📅 Seeding 20+ events...');
    const eventTitles = [
      'Sunburn Festival', 'Global Tech Summit', 'IPL Semi Finals', 'Modern Art Expo', 'Laughter Riot', 
      'Shakespeare in the Park', 'React Native Workshop', 'Street Food Carnival', 'Unicorn Pitch Day', 
      'Valorant Invitational', 'Zen Yoga Session', 'Electronic Night', 'Web3 Conference', 'NBA India Tour',
      'Van Gogh Immersive', 'Standup Marathon', 'Broadway Mumbai', 'Node.js Deep Dive', 'Dessert Festival',
      'AI Hackathon', 'Mindfulness Camp', 'Rock On Concert', 'Fintech Expo'
    ];

    const eventIds = [];
    for (let i = 0; i < eventTitles.length; i++) {
      const title = eventTitles[i];
      const city = randomElement(cities);
      const cat = randomElement(categories);
      const org = randomElement(organizers);
      const start = new Date(2026, 4, 9 + i, 18, 0, 0); // Spreading around May 2026
      const end = new Date(start);
      end.setHours(end.getHours() + 4);

      const res = await client.query(`
        INSERT INTO public.events (organizer_id, title, description, category_id, city_id, status, venue, total_seats, available_seats, start_date, end_date)
        VALUES ($1, $2, $3, $4, $5, 'PUBLISHED', $6, 100, 100, $7, $8)
        RETURNING id;
      `, [org, title, `Experience the best of ${title} in ${city.name}.`, cat.id, city.id, `${city.name} Stadium`, start, end]);
      
      const eid = res.rows[0].id;
      eventIds.push(eid);

      // Seat Categories
      const scRes = await client.query(`
        INSERT INTO public.seat_categories (event_id, name, price, total_seats, available_seats)
        VALUES 
          ($1, 'VIP', ${randomInt(3000, 8000)}, 20, 20),
          ($1, 'General', ${randomInt(500, 2000)}, 80, 80)
        RETURNING id, name;
      `, [eid]);

      const vipId = scRes.rows.find(r => r.name === 'VIP').id;
      const genId = scRes.rows.find(r => r.name === 'General').id;

      for (let j = 1; j <= 5; j++) {
        await client.query('INSERT INTO public.seats (event_id, seat_category_id, seat_number, status) VALUES ($1, $2, $3, $4)', 
          [eid, vipId, `V-${j}`, 'AVAILABLE']);
        await client.query('INSERT INTO public.seats (event_id, seat_category_id, seat_number, status) VALUES ($1, $2, $3, $4)', 
          [eid, genId, `G-${j}`, 'AVAILABLE']);
      }
    }

    // 5. Bookings & Tickets (20+)
    console.log('🎟️ Seeding 20+ bookings...');
    for (let i = 0; i < 25; i++) {
      const user = randomElement(regularUsers);
      const event = randomElement(eventIds);
      const seatRes = await client.query('SELECT id FROM seats WHERE event_id = $1 AND status = \'AVAILABLE\' LIMIT 1', [event]);
      if (seatRes.rows.length === 0) continue;
      
      const sid = seatRes.rows[0].id;
      const booking = await client.query(`
        INSERT INTO public.bookings (user_id, event_id, total_amount, status, payment_status)
        VALUES ($1, $2, 2000, 'CONFIRMED', 'PAID') RETURNING id;
      `, [user, event]);

      await client.query('UPDATE public.seats SET status = \'SOLD\' WHERE id = $1', [sid]);
      
      await client.query(`
        INSERT INTO public.tickets (booking_id, user_id, event_id, seat_id, ticket_number, status)
        VALUES ($1, $2, $3, $4, $5, 'ACTIVE')
      `, [booking.rows[0].id, user, event, sid, 'TICK-' + nanoid(8)]);
    }

    // 6. Marketplace (20+)
    console.log('🏪 Seeding 20+ marketplace listings...');
    const ticketRes = await client.query('SELECT id, user_id FROM public.tickets LIMIT 20');
    for (const t of ticketRes.rows) {
      await client.query(`
        INSERT INTO public.marketplace_listings (ticket_id, seller_id, price, status)
        VALUES ($1, $2, $3, 'ACTIVE')
      `, [t.id, t.user_id, randomInt(1000, 5000)]);
    }

    // 7. Telemetry & Logs
    console.log('📊 Seeding logs...');
    for (const uid of userIds) {
      await client.query("INSERT INTO public.notifications (user_id, title, message, type) VALUES ($1, 'System Ready', 'Your account is now seeded.', 'INFO')", [uid]);
      await client.query("INSERT INTO public.audit_logs (user_id, action, resource_type) VALUES ($1, 'LOGIN', 'user')", [uid]);
    }

    await client.query('COMMIT');
    console.log('✅ Deep seed completed successfully!');
    printSeedCredentials(specificUsers, seedPassword);
    console.log(`  (${allUsers.length - specificUsers.length} generated userN@example.com accounts use the throwaway password 'password123')`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();

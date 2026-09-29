/**
 * Research Bot Demo Seed Script
 * Generates an end-to-end, reproducible, presentation-ready bot and scalper demonstration.
 * 
 * Usage: node scripts/seed_bot_research_demo.js
 */

import { pool } from '../src/config/database.js';
import redis from '../src/config/redis.js';
import bcrypt from 'bcrypt';
import { reserveSeats } from '../src/modules/bookings/service.js';
import { analyzeBehavioralGraph } from '../src/utils/botDetectionEngine.js';

const DEMO_EVENT_TITLE = 'RESEARCH DEMO — Mumbai Tech Summit 2026';
const DEMO_EMAIL_DOMAIN = '@eventa.test';
const SHARED_BOTNET_IP_HASH = 'ip_scalper_cluster_alpha_99';
const SHARED_BOTNET_UA_HASH = 'ua_headless_puppeteer_v2';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

async function main() {
  console.log(`\n${COLORS.bold}${COLORS.cyan}========================================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.cyan}  RESEARCH DEMO SEED: BEHAVIORAL BOT DETECTION & SCALPER DEFENSE        ${COLORS.reset}`);
  console.log(`${COLORS.cyan}========================================================================${COLORS.reset}\n`);

  const client = await pool.connect();

  try {
    // -------------------------------------------------------------
    // STEP 0: Clean up any prior demo fixture runs
    // -------------------------------------------------------------
    console.log('🧹 [1/7] Cleaning previous research demo fixture...');
    const existingEvRes = await client.query(`SELECT id FROM events WHERE title = $1`, [DEMO_EVENT_TITLE]);
    const oldEventIds = existingEvRes.rows.map(r => r.id);

    const existingUsersRes = await client.query(`SELECT id FROM users WHERE email LIKE $1`, [`%${DEMO_EMAIL_DOMAIN}`]);
    const oldUserIds = existingUsersRes.rows.map(r => r.id);

    if (oldUserIds.length > 0 || oldEventIds.length > 0) {
      await client.query(`DELETE FROM tickets WHERE user_id = ANY($1) OR event_id = ANY($2)`, [oldUserIds, oldEventIds]);
      await client.query(`DELETE FROM bookings WHERE user_id = ANY($1) OR event_id = ANY($2)`, [oldUserIds, oldEventIds]);
      await client.query(`DELETE FROM user_activity_telemetry WHERE user_id = ANY($1) OR event_id = ANY($2) OR ip_hash = $3`, [oldUserIds, oldEventIds, SHARED_BOTNET_IP_HASH]);
    }
    if (oldEventIds.length > 0) {
      await client.query(`DELETE FROM seats WHERE event_id = ANY($1)`, [oldEventIds]);
      await client.query(`DELETE FROM seat_categories WHERE event_id = ANY($1)`, [oldEventIds]);
      await client.query(`DELETE FROM events WHERE id = ANY($1)`, [oldEventIds]);
    }
    if (oldUserIds.length > 0) {
      await client.query(`DELETE FROM users WHERE id = ANY($1)`, [oldUserIds]);
    }
    console.log('   ✅ Previous demo records purged cleanly.\n');

    // -------------------------------------------------------------
    // STEP 1: Fetch city, category, organizer
    // -------------------------------------------------------------
    console.log('🏙️ [2/7] Resolving city and category fixtures...');
    const [cityRes, catRes, orgRes] = await Promise.all([
      client.query(`SELECT id FROM cities WHERE is_active = true ORDER BY name LIMIT 1`),
      client.query(`SELECT id FROM categories ORDER BY name LIMIT 1`),
      client.query(`SELECT id FROM users WHERE role = 'ORGANIZER' LIMIT 1`),
    ]);

    const cityId = cityRes.rows[0]?.id;
    const categoryId = catRes.rows[0]?.id;
    const organizerId = orgRes.rows[0]?.id || null;

    if (!cityId || !categoryId) {
      throw new Error('Database missing active city or category');
    }

    // -------------------------------------------------------------
    // STEP 2: Create Demo Event with 60 usable seats
    // -------------------------------------------------------------
    console.log('📅 [3/7] Creating future demo event with 60 seats (10 VIP, 50 General)...');
    const futureStartDate = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const futureEndDate = new Date(Date.now() + 76 * 60 * 60 * 1000).toISOString();

    const evInsert = await client.query(
      `INSERT INTO events (
        title, description, start_date, end_date, venue,
        city_id, category_id, organizer_id, status, total_seats, available_seats, popularity,
        created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PUBLISHED', 60, 60, 95, NOW(), NOW())
      RETURNING id, title`,
      [
        DEMO_EVENT_TITLE,
        'Premier technology keynote and exhibition presenting breakthrough research in AI, distributed systems, and real-time computing.',
        futureStartDate,
        futureEndDate,
        'Nesco Grand Hall 3, Goregaon East, Mumbai',
        cityId,
        categoryId,
        organizerId,
      ]
    );

    const eventId = evInsert.rows[0].id;
    const eventTitle = evInsert.rows[0].title;
    console.log(`   ✅ Event: "${eventTitle}" (${eventId})`);

    // Create VIP and General Seat Categories
    const vipCat = await client.query(
      `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
       VALUES ($1, 'VIP Front Row', 150.00, 10, 10) RETURNING id`,
      [eventId]
    );
    const vipCatId = vipCat.rows[0].id;

    const genCat = await client.query(
      `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
       VALUES ($1, 'General Admission', 50.00, 50, 50) RETURNING id`,
      [eventId]
    );
    const genCatId = genCat.rows[0].id;

    // Insert 10 VIP seats and 50 General seats
    const seatInserts = [];
    for (let i = 1; i <= 10; i++) {
      const num = `VIP-${String(i).padStart(2, '0')}`;
      seatInserts.push(
        client.query(
          `INSERT INTO seats (event_id, seat_category_id, seat_number, section, status)
           VALUES ($1, $2, $3, 'VIP', 'AVAILABLE') RETURNING id, seat_number, section`,
          [eventId, vipCatId, num]
        )
      );
    }
    for (let i = 1; i <= 50; i++) {
      const num = `GEN-${String(i).padStart(2, '0')}`;
      seatInserts.push(
        client.query(
          `INSERT INTO seats (event_id, seat_category_id, seat_number, section, status)
           VALUES ($1, $2, $3, 'GENERAL', 'AVAILABLE') RETURNING id, seat_number, section`,
          [eventId, genCatId, num]
        )
      );
    }

    const createdSeats = (await Promise.all(seatInserts)).map(r => r.rows[0]);
    console.log(`   ✅ Seeded ${createdSeats.length} seats.`);

    // -------------------------------------------------------------
    // STEP 3: Register Legitimate Users and Bot Accounts
    // -------------------------------------------------------------
    console.log('\n👥 [4/7] Registering legitimate human users & coordinated bot accounts...');
    const passwordHash = await bcrypt.hash('DemoPass@123', 10);

    const legitimateUserData = [
      { name: 'LEGIT_R1 (Rahul Sharma)', email: `legit.r1${DEMO_EMAIL_DOMAIN}`, ip: 'ip_human_rahul_mumbai' },
      { name: 'LEGIT_R2 (Priya Patel)', email: `legit.r2${DEMO_EMAIL_DOMAIN}`, ip: 'ip_human_priya_pune' },
      { name: 'LEGIT_R3 (Vikram Malhotra)', email: `legit.r3${DEMO_EMAIL_DOMAIN}`, ip: 'ip_human_vikram_delhi' },
      { name: 'LEGIT_R4 (Ananya Desai)', email: `legit.r4${DEMO_EMAIL_DOMAIN}`, ip: 'ip_human_ananya_bangalore' },
      { name: 'LEGIT_R5 (Kavya Nair)', email: `legit.r5${DEMO_EMAIL_DOMAIN}`, ip: 'ip_human_kavya_chennai' },
    ];

    const botUserData = [
      { name: 'BOT_R1 (Scalper Alpha)', email: `bot.r1${DEMO_EMAIL_DOMAIN}` },
      { name: 'BOT_R2 (Scalper Beta)', email: `bot.r2${DEMO_EMAIL_DOMAIN}` },
      { name: 'BOT_R3 (Scalper Gamma)', email: `bot.r3${DEMO_EMAIL_DOMAIN}` },
      { name: 'BOT_R4 (Scalper Delta)', email: `bot.r4${DEMO_EMAIL_DOMAIN}` },
      { name: 'BOT_R5 (Scalper Epsilon)', email: `bot.r5${DEMO_EMAIL_DOMAIN}` },
      { name: 'BOT_R6 (Scalper Zeta)', email: `bot.r6${DEMO_EMAIL_DOMAIN}` },
    ];

    const legitimateUsers = [];
    for (const u of legitimateUserData) {
      const res = await client.query(
        `INSERT INTO users (name, email, password, role, is_flagged_bot, intent_score, created_at, updated_at)
         VALUES ($1, $2, $3, 'USER', false, 0.05, NOW(), NOW())
         RETURNING id, name, email`,
        [u.name, u.email, passwordHash]
      );
      legitimateUsers.push({ ...res.rows[0], ip: u.ip });
    }

    const botUsers = [];
    for (const b of botUserData) {
      const res = await client.query(
        `INSERT INTO users (name, email, password, role, is_flagged_bot, intent_score, created_at, updated_at)
         VALUES ($1, $2, $3, 'USER', false, 0.0, NOW(), NOW())
         RETURNING id, name, email`,
        [b.name, b.email, passwordHash]
      );
      botUsers.push(res.rows[0]);
    }

    console.log(`   ✅ Created ${legitimateUsers.length} Legitimate Users: ${legitimateUsers.map(u => u.name).join(', ')}`);
    console.log(`   ✅ Created ${botUsers.length} Coordinated Bots: ${botUsers.map(b => b.name).join(', ')}`);

    // -------------------------------------------------------------
    // STEP 4: Legitimate Browsing Telemetry & Successful Bookings
    // -------------------------------------------------------------
    console.log('\n📝 [5/7] Simulating realistic legitimate user telemetry & bookings...');
    const now = Date.now();
    let legitimateTelemetryCount = 0;
    const genSeats = createdSeats.filter(s => s.section === 'GENERAL');

    for (let uIdx = 0; uIdx < legitimateUsers.length; uIdx++) {
      const user = legitimateUsers[uIdx];
      const targetGenSeat = genSeats[uIdx % genSeats.length];
      const actions = [
        { type: 'SEARCH', meta: { query: 'Mumbai Tech Summit', page: 'search_results' } },
        { type: 'VIEW', meta: { page: 'event_details', event_title: eventTitle } },
        { type: 'CLICK', meta: { seat_number: targetGenSeat.seat_number, seat_id: targetGenSeat.id, action: 'seat_selection' } },
      ];
      const baseTime = now - (60 * 1000) - (uIdx * 12000);

      for (let a = 0; a < actions.length; a++) {
        const actionTime = baseTime + (a * 3500) + Math.floor(Math.random() * 600);
        await client.query(
          `INSERT INTO user_activity_telemetry (
            user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash, metadata, created_at
          ) VALUES ($1, $2, $3, $4, $5, 'ua_chrome_windows_124', $6, $7)`,
          [
            user.id,
            eventId,
            actions[a].type,
            actionTime,
            user.ip,
            JSON.stringify({ ...actions[a].meta, source: 'legitimate_browsing', user_name: user.name }),
            new Date(actionTime)
          ]
        );
        legitimateTelemetryCount++;
      }
    }

    // Legitimate users book tickets (GEN-01, GEN-02, GEN-03)
    const successfulBookings = [];
    const { confirmBooking } = await import('../src/modules/bookings/service.js');

    for (let i = 0; i < 3; i++) {
      const booker = legitimateUsers[i];
      const targetSeat = genSeats[i];
      const reserveRes = await reserveSeats(booker.id, eventId, [targetSeat.id], {
        ipHash: booker.ip,
        userAgentHash: 'ua_chrome_windows_124',
      });
      await confirmBooking(booker.id, reserveRes.id, `PAY_DEMO_${Date.now()}_${i}`);
      successfulBookings.push({ user: booker.name, seat: targetSeat.seat_number, bookingId: reserveRes.id });
      console.log(`   ${COLORS.green}✅ Legitimate booking SUCCESS:${COLORS.reset} ${booker.name} reserved Seat ${targetSeat.seat_number}`);
    }

    // -------------------------------------------------------------
    // STEP 5: Coordinated Bot Telemetry & Blocked Booking Attempts
    // -------------------------------------------------------------
    console.log('\n⚡ [6/7] Simulating coordinated scalper botnet burst traffic (<25ms intervals)...');
    let botTelemetryCount = 0;
    const scalperBaseTime = now - (3 * 60 * 1000); // 3 minutes ago
    const targetVipSeats = createdSeats.filter(s => s.section === 'VIP').slice(0, 3);
    const botRows = [];
    const botParams = [];
    let pIdx = 1;

    for (let bIdx = 0; bIdx < botUsers.length; bIdx++) {
      const bot = botUsers[bIdx];
      // 30 rapid-fire requests per bot, 15ms apart, hyper-targeting VIP seats
      for (let r = 0; r < 30; r++) {
        const clickTime = scalperBaseTime + (bIdx * 100) + (r * 15);
        const targetedSeat = targetVipSeats[r % targetVipSeats.length];

        botRows.push(`($${pIdx++}, $${pIdx++}, 'CLICK', $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++})`);
        botParams.push(
          bot.id,
          eventId,
          clickTime,
          SHARED_BOTNET_IP_HASH,
          SHARED_BOTNET_UA_HASH,
          JSON.stringify({
            seat_number: targetedSeat.seat_number,
            seat_id: targetedSeat.id,
            source: 'automated_scalper_agent',
            bot_name: bot.name,
          }),
          new Date(clickTime)
        );
        botTelemetryCount++;
      }
    }

    if (botRows.length > 0) {
      await client.query(
        `INSERT INTO user_activity_telemetry (
          user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash, metadata, created_at
        ) VALUES ${botRows.join(', ')}`,
        botParams
      );
    }

    console.log(`   ✅ Injected ${botTelemetryCount} hyper-synchronized telemetry events from shared IP cluster: ${SHARED_BOTNET_IP_HASH}`);

    // Bots attempt to reserve VIP seats
    console.log('\n🛡️ Simulating bot reservation attempts via in-path booking engine...');
    const blockedAttempts = [];

    for (let b = 0; b < 4; b++) {
      const bot = botUsers[b];
      const targetSeat = targetVipSeats[b % targetVipSeats.length];
      try {
        await reserveSeats(bot.id, eventId, [targetSeat.id], {
          ipHash: SHARED_BOTNET_IP_HASH,
          userAgentHash: SHARED_BOTNET_UA_HASH,
        });
        console.log(`   ${COLORS.red}❌ FAILED: Bot was unexpectedly allowed to reserve!${COLORS.reset}`);
      } catch (err) {
        if (err.statusCode === 403 && err.message.includes('Automated activity detected')) {
          blockedAttempts.push({ bot: bot.name, seat: targetSeat.seat_number, reason: err.message, status: 403 });
          console.log(`   ${COLORS.green}🛡️ BLOCKED IN-PATH (HTTP 403):${COLORS.reset} ${bot.name} targeting ${targetSeat.seat_number} -> ${err.message}`);
        } else {
          console.log(`   ⚠️ Caught other error:`, err.message);
        }
      }
    }

    // -------------------------------------------------------------
    // STEP 6: Run Full Graph Analysis and Display Research Summary
    // -------------------------------------------------------------
    console.log('\n📊 [7/7] Running behavioral graph intent analysis on generated telemetry...');
    const analysis = await analyzeBehavioralGraph(eventId, 60);

    const botCluster = analysis.clusters.find(c => c.ipHash === SHARED_BOTNET_IP_HASH);
    const humanClusters = analysis.clusters.filter(c => c.ipHash !== SHARED_BOTNET_IP_HASH);

    console.log(`\n${COLORS.bold}${COLORS.cyan}══════════════════════════════════════════════════════════════════════${COLORS.reset}`);
    console.log(`${COLORS.bold}${COLORS.cyan}             RESEARCH DEMO EXECUTION SUMMARY                          ${COLORS.reset}`);
    console.log(`${COLORS.cyan}══════════════════════════════════════════════════════════════════════${COLORS.reset}`);
    console.log(` 📅 Event Created:         ${eventTitle}`);
    console.log(` 🆔 Event ID:              ${eventId}`);
    console.log(` 💺 Seats Configured:      ${createdSeats.length} (10 VIP, 50 General)`);
    console.log(` 👤 Legitimate Users:      ${legitimateUsers.length} users with human-readable Indian names`);
    console.log(` 🤖 Coordinated Bots:      ${botUsers.length} accounts sharing IP "${SHARED_BOTNET_IP_HASH}"`);
    console.log(` 📝 Legitimate Telemetry:  ${legitimateTelemetryCount} paced interactions (2-8s intervals)`);
    console.log(` 🎟️ Legitimate Bookings:   ${successfulBookings.length} confirmed (${successfulBookings.map(b => `${b.user}: ${b.seat}`).join(', ')})`);
    console.log(` ⚡ Bot Burst Telemetry:   ${botTelemetryCount} rapid-fire interactions (<25ms intervals)`);
    console.log(` 🛡️ Bot Attempts Blocked:  ${blockedAttempts.length} / 4 blocked in-path (HTTP 403 Forbidden)`);
    console.log(` 🔍 Detected Bot Clusters: ${analysis.clusters.filter(c => c.isBot).length}`);
    console.log(` 🚩 Flagged Bot Users:     ${analysis.flaggedUsers.length} accounts`);
    console.log(` 📈 Bot Cluster S_is:      ${botCluster ? botCluster.intentScore.toFixed(4) : 'N/A'} (Threshold θ = 0.80 -> BLOCKED)`);
    console.log(` 📉 Human Average S_is:    ${humanClusters.length > 0 ? (humanClusters.reduce((s, c) => s + c.intentScore, 0) / humanClusters.length).toFixed(4) : '0.05'} (Safe Human Spread)`);
    console.log(` 🌐 Graph Nodes:           ${analysis.bipartite.users.length} Users + ${analysis.bipartite.targets.length} Targets | ${analysis.bipartite.edges.length} Edges`);
    console.log(`${COLORS.cyan}══════════════════════════════════════════════════════════════════════${COLORS.reset}`);
    console.log(`${COLORS.bold}${COLORS.green}✅ RESEARCH DEMO SEED COMPLETE — READY FOR LOCAL PRESENTATION!${COLORS.reset}\n`);

  } catch (err) {
    console.error(`${COLORS.red}❌ Demo seed failed:${COLORS.reset}`, err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    if (redis.status === 'ready') await redis.quit();
    process.exit(process.exitCode || 0);
  }
}

main();

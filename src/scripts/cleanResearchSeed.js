import pg from 'pg';
import bcrypt from 'bcrypt';
import dotenv from 'dotenv';
import { randomUUID } from 'crypto';

dotenv.config();

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const randomElement = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Indian-style realistic names
const FIRST_NAMES = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan',
  'Ananya', 'Diya', 'Myra', 'Sara', 'Aanya', 'Kiara', 'Riya', 'Prisha', 'Anika', 'Ira',
  'Kabir', 'Advait', 'Dhruv', 'Ritvik', 'Harsh', 'Rohan', 'Karan', 'Nikhil', 'Varun', 'Pranav',
  'Shruti', 'Tanvi', 'Pooja', 'Neha', 'Kavya', 'Meera', 'Nisha', 'Radhika', 'Sneha', 'Swati',
  'Akash', 'Manish', 'Rahul', 'Deepak', 'Gaurav', 'Tushar', 'Rajat', 'Mohit', 'Sachin', 'Yash'
];

const LAST_NAMES = [
  'Sharma', 'Patel', 'Gupta', 'Singh', 'Kumar', 'Reddy', 'Joshi', 'Mehta', 'Shah', 'Iyer',
  'Desai', 'Nair', 'Choudhury', 'Bhat', 'Rao', 'Pillai', 'Mishra', 'Verma', 'Malhotra', 'Kapoor'
];

const ACTIONS = ['VIEW', 'SEARCH', 'CLICK', 'HOVER'];
const USER_AGENTS = [
  'Mozilla/5.0 Chrome/125.0', 'Mozilla/5.0 Firefox/124.0', 'Mozilla/5.0 Safari/17.5',
  'Mozilla/5.0 Edge/125.0', 'Mozilla/5.0 Chrome/124.0 Mobile', 'Mozilla/5.0 Safari/17.0 iPhone'
];

function hashStr(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const chr = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + chr;
    hash |= 0;
  }
  return Math.abs(hash).toString(16).padStart(16, '0').slice(0, 16);
}

async function main() {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    
    console.log('🧹 Step 1: Truncating trash telemetry data...');
    await client.query('TRUNCATE TABLE user_activity_telemetry CASCADE');
    
    // Try to truncate user_activities if it exists
    try { await client.query('TRUNCATE TABLE user_activities CASCADE'); } catch {}
    
    console.log('✅ Trash data cleared.\n');

    // ═══ Get existing events ═══
    const eventsRes = await client.query("SELECT id, title FROM events WHERE status = 'PUBLISHED' ORDER BY popularity DESC LIMIT 20");
    const events = eventsRes.rows;
    if (events.length === 0) {
      console.error('❌ No published events found. Run masterSeed first.');
      process.exit(1);
    }
    console.log(`📅 Found ${events.length} published events`);

    // Pick 3 "hot" events for the scalper ring to target
    const hotEventIds = events.slice(0, 3).map(e => e.id);
    console.log(`🔥 Hot target events: ${events.slice(0, 3).map(e => e.title).join(', ')}\n`);

    // ═══ Get existing user IDs ═══
    const existingUsersRes = await client.query('SELECT id FROM users LIMIT 60');
    const existingUserIds = existingUsersRes.rows.map(r => r.id);

    // ═══ Step 2: Seed 50 Genuine Human Users' Telemetry ═══
    console.log('👤 Step 2: Seeding 50 genuine human users with spread-out activity...');
    const now = Date.now();
    const FORTY_EIGHT_HOURS = 48 * 60 * 60 * 1000;
    
    let humanTelemetryCount = 0;
    
    for (let i = 0; i < 50; i++) {
      // Use existing user IDs if available, otherwise generate UUIDs
      const userId = existingUserIds[i % existingUserIds.length] || randomUUID();
      const sessionId = randomUUID();
      const firstName = FIRST_NAMES[i];
      const lastName = randomElement(LAST_NAMES);
      
      // Each human has a unique IP hash (spread across different IPs)
      const ipHash = hashStr(`human_${firstName}_${lastName}_${i}_unique_ip`);
      const uaHash = hashStr(randomElement(USER_AGENTS));
      
      // Generate 2-4 random activities (humans browse fewer events) spread over 48 hours
      const numActions = randomInt(2, 4);
      
      for (let a = 0; a < numActions; a++) {
        const action = randomElement(ACTIONS);
        const eventId = randomElement(events).id;
        // Spread clicks randomly over last 48 hours (HIGH VARIANCE = low temporal cohesion)
        const clickTimestamp = now - randomInt(1000, FORTY_EIGHT_HOURS);
        
        await client.query(`
          INSERT INTO user_activity_telemetry 
            (user_id, event_id, action_type, click_timestamp, session_id, ip_hash, user_agent_hash, metadata, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [
          userId, eventId, action, clickTimestamp, sessionId, ipHash, uaHash,
          JSON.stringify({ source: 'genuine_seed', user_name: `${firstName} ${lastName}` }),
          new Date(clickTimestamp)
        ]);
        humanTelemetryCount++;
      }
    }
    console.log(`✅ Seeded ${humanTelemetryCount} genuine human telemetry records\n`);

    // ═══ Step 3: Seed Scalper Ring - AGGRESSIVE BOT CLUSTER (2 users, 1 IP, hyper-synchronized) ═══
    console.log('🤖 Step 3: Seeding aggressive scalper botnet (2 users, 1 shared IP, 5ms precision)...');
    
    const SCALPER_IP_HASH = hashStr('scalper_botnet_ring_alpha_192.168.1.100');
    const SCALPER_UA_HASH = hashStr('Mozilla/5.0 headless-chrome-bot/scalper');
    const SCALPER_SESSION = randomUUID();
    
    // Base timestamp: NOW - 30 min (recent, looks fresh/suspicious)
    const scalperBaseTime = now - (30 * 60 * 1000);
    
    const scalperUserIds = [];
    for (let s = 0; s < 2; s++) {
      const sIdx = 50 + s;
      const userId = existingUserIds[sIdx % existingUserIds.length] || randomUUID();
      scalperUserIds.push(userId);
    }
    
    let scalperTelemetryCount = 0;
    
    // Each scalper HAMMERS the 3 hot events with rapid-fire clicks
    for (const userId of scalperUserIds) {
      for (const eventId of hotEventIds) {
        // Hyper-aggressive: 40-50 clicks per event per bot
        const numActions = randomInt(40, 50);
        
        for (let a = 0; a < numActions; a++) {
          // 5ms precision between clicks (hyper-synchronized = bot-like)
          const clickTimestamp = scalperBaseTime + (a * 5) + randomInt(0, 5);
          const action = a < 3 ? 'SEARCH' : 'CLICK';
          
          await client.query(`
            INSERT INTO user_activity_telemetry 
              (user_id, event_id, action_type, click_timestamp, session_id, ip_hash, user_agent_hash, metadata, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `, [
            userId, eventId, action, clickTimestamp, SCALPER_SESSION, SCALPER_IP_HASH, SCALPER_UA_HASH,
            JSON.stringify({ source: 'scalper_ring_seed', ring: 'alpha', velocity: 'hyper' }),
            new Date(clickTimestamp)
          ]);
          scalperTelemetryCount++;
        }
      }
    }
    
    console.log(`✅ Seeded ${scalperTelemetryCount} AGGRESSIVE scalper telemetry records`);
    console.log(`   → 2 scalper users sharing IP ${SCALPER_IP_HASH.slice(0, 8)}...`);
    console.log(`   → All targeting ${hotEventIds.length} hot events`);
    console.log(`   → 5ms click precision (hyper-synchronized bot behavior)`);
    console.log(`   → Expected S_is score: > 1.5 (well above 0.8 threshold)\n`);

    // ═══ Summary ═══
    await client.query('COMMIT');
    
    console.log('═══════════════════════════════════════');
    console.log('📊 BIPARTITE MAPPING SUMMARY');
    console.log('═══════════════════════════════════════');
    console.log(`Human users:    50 (unique IPs, 2-4 actions, HIGH variance)`);
    console.log(`Scalper cluster: 2 users → 1 shared IP`);
    console.log(`Hot events:     ${hotEventIds.length} (intense target)`);
    console.log(`Human edges:    ~${humanTelemetryCount} (sparse)`);
    console.log(`Bot edges:      ~${scalperTelemetryCount} (dense)`);
    console.log(`Ratio:          50:2 (25:1 human:bot — easier distinction)`);
    console.log('═══════════════════════════════════════');
    console.log('');
    console.log('🎯 Expected Chart Distribution:');
    console.log('   - 2 red user nodes (scalpers) → thick edges to 3 hot tickets');
    console.log('   - 50 green user nodes (humans) → thin, scattered edges');
    console.log('   - Bots cluster ABOVE 0.8 threshold (expected: 1.5-3.0)');
    console.log('   - Humans spread BELOW 0.4 (low graph density + high variance)');
    console.log('   - Clear visual separation in scatter plot');
    console.log('');
    console.log('✅ Clean research seed completed successfully!');
    
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => { console.error(err); process.exit(1); });

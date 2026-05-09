/**
 * Research Data Seeding Script
 * Populates user_activity_telemetry with realistic and bot cluster data
 * for Pillar 2 Bot Detection evaluation
 */

import crypto from 'node:crypto';
import { pool } from '../config/database.js';

const TOTAL_ROWS = 1000;
const NORMAL_RATIO = 0.8; // 80% normal users
const BOT_RATIO = 0.2; // 20% bot cluster

// Generate random hash-like strings (IP and user agent hashes)
function generateHash() {
  return Math.random().toString(16).substring(2, 18);
}

// Generate realistic IP hashes
function generateIPHash() {
  const ips = ['192.168.1.', '10.0.0.', '172.16.0.'];
  const base = ips[Math.floor(Math.random() * ips.length)];
  const suffix = Math.floor(Math.random() * 255);
  return crypto
    .createHash('sha256')
    .update(base + suffix)
    .digest('hex')
    .substring(0, 16);
}

// Generate realistic user agent hashes
function generateUserAgentHash() {
  const agents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    'Mozilla/5.0 (X11; Linux x86_64)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 14_6)',
  ];
  const agent = agents[Math.floor(Math.random() * agents.length)];
  return crypto
    .createHash('sha256')
    .update(agent + Math.random())
    .digest('hex')
    .substring(0, 16);
}

// Generate realistic event IDs from existing events
async function getRandomEventIds(count) {
  const result = await pool.query('SELECT id FROM events LIMIT $1', [count]);
  return result.rows.map(r => r.id);
}

// Generate realistic user IDs from existing users
async function getRandomUserIds(count) {
  const result = await pool.query('SELECT id FROM users LIMIT $1', [count]);
  return result.rows.map(r => r.id);
}

// Seed normal user activity (80% of data)
async function seedNormalActivity(eventIds, userIds) {
  const normalCount = Math.floor(TOTAL_ROWS * NORMAL_RATIO);
  const rows = [];

  for (let i = 0; i < normalCount; i++) {
    const eventId = eventIds[Math.floor(Math.random() * eventIds.length)];
    const userId = userIds[Math.floor(Math.random() * userIds.length)];
    
    // Spread timestamps across a week (varied behavior)
    const baseTime = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const timestamp = baseTime + Math.random() * 7 * 24 * 60 * 60 * 1000;
    
    const actionTypes = ['VIEW', 'CLICK', 'PAN', 'CART'];
    const actionType = actionTypes[Math.floor(Math.random() * actionTypes.length)];

    rows.push({
      userId,
      eventId,
      actionType,
      timestamp: Math.floor(timestamp),
      sessionId: null,
      ipHash: generateIPHash(),
      userAgentHash: generateUserAgentHash(),
      metadata: JSON.stringify({ route: '/api/events', method: 'GET' }),
    });
  }

  return rows;
}

// Seed bot cluster activity (20% of data)
async function seedBotCluster(eventIds, userIds) {
  const botCount = Math.floor(TOTAL_ROWS * BOT_RATIO);
  const rows = [];

  // Create 20 "bot" user IDs (reuse first 20 from user pool)
  const botUserIds = userIds.slice(0, Math.min(20, userIds.length));
  const botEventId = eventIds[0]; // All bots target same event
  const botIPHash = generateHash(); // All bots use same IP (suspicious)
  
  // Bots click within a 50ms window (synchronized intent)
  const botBaseTimestamp = Date.now() - 5 * 60 * 1000; // 5 minutes ago
  
  for (let i = 0; i < botCount; i++) {
    const userId = botUserIds[i % botUserIds.length];
    
    // All clicks within 50ms window = high temporal cohesion (suspicious)
    const timestamp = botBaseTimestamp + Math.floor(Math.random() * 50);

    rows.push({
      userId,
      eventId: botEventId,
      actionType: 'CLICK', // All bots click (booking intent)
      timestamp,
      sessionId: null,
      ipHash: botIPHash, // Same IP = synchronized behavior
      userAgentHash: generateHash(), // Slight variation to avoid exact duplicates
      metadata: JSON.stringify({ route: '/api/bookings/reserve', method: 'POST' }),
    });
  }

  return rows;
}

// Insert all rows into user_activity_telemetry
async function insertTelemetryRows(rows) {
  const insertQuery = `
    INSERT INTO user_activity_telemetry 
    (user_id, event_id, action_type, click_timestamp, session_id, ip_hash, user_agent_hash, metadata, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
  `;

  for (const row of rows) {
    try {
      await pool.query(insertQuery, [
        row.userId,
        row.eventId,
        row.actionType,
        row.timestamp,
        row.sessionId,
        row.ipHash,
        row.userAgentHash,
        row.metadata,
      ]);
    } catch (err) {
      console.error(`Failed to insert row:`, err?.message || err);
    }
  }

  console.log(`✅ Inserted ${rows.length} telemetry rows`);
}

// Main seeding function
async function seedResearchData() {
  try {
    console.log('🌱 Seeding research data for Bot Detection...');

    // Fetch existing IDs
    const eventIds = await getRandomEventIds(50);
    const userIds = await getRandomUserIds(100);

    if (eventIds.length === 0 || userIds.length === 0) {
      console.error('❌ No events or users found. Please seed events/users first.');
      process.exit(1);
    }

    console.log(`Found ${eventIds.length} events and ${userIds.length} users`);

    // Generate and insert normal activity (80%)
    console.log('📊 Seeding normal user activity (80%)...');
    const normalRows = await seedNormalActivity(eventIds, userIds);
    await insertTelemetryRows(normalRows);

    // Generate and insert bot cluster (20%)
    console.log('🤖 Seeding bot cluster activity (20%)...');
    const botRows = await seedBotCluster(eventIds, userIds);
    await insertTelemetryRows(botRows);

    console.log(`✅ Research data seeding complete!`);
    console.log(`   - Normal activity: ${normalRows.length} rows (80%)`);
    console.log(`   - Bot cluster: ${botRows.length} rows (20%, same event, same IP, <50ms window)`);
    console.log(`   - Total: ${TOTAL_ROWS} rows in user_activity_telemetry`);

    process.exit(0);
  } catch (err) {
    console.error('❌ Seeding failed:', err?.message || err);
    process.exit(1);
  }
}

seedResearchData();

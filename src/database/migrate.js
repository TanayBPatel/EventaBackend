/**
 * Safe Schema Migration Script
 * 
 * Uses ALTER TABLE ... ADD COLUMN IF NOT EXISTS — never drops/recreates tables.
 * Baseline schema from src/scripts/masterSeed.js.
 * Each statement wrapped in try/catch so one failure doesn't crash the rest.
 * 
 * Usage: npm run migrate
 */

import { pool } from '../config/database.js';

const migrations = [
  // ── users table patches ──
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS metadata JSONB`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_flagged_bot BOOLEAN DEFAULT FALSE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS intent_score NUMERIC(6,4)`,

  // ── bookings table patches ──
  `ALTER TABLE bookings ADD COLUMN IF NOT EXISTS lock_strategy VARCHAR(20)`,
  `ALTER TABLE bookings ADD COLUMN IF NOT EXISTS active_connections_at_booking_time INT`,
  `ALTER TABLE bookings ADD COLUMN IF NOT EXISTS intent_score_at_booking NUMERIC(6,4)`,

  // ── tickets table patches ──
  `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS shared_secret_seed VARCHAR(32)`,

  // ── user_activity_telemetry: ensure table + critical columns ──
  `CREATE TABLE IF NOT EXISTS user_activity_telemetry (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    event_id UUID,
    action_type VARCHAR(50),
    click_timestamp BIGINT,
    interaction_strength NUMERIC(4,2),
    session_id UUID,
    ip_hash VARCHAR(64),
    user_agent_hash VARCHAR(64),
    metadata JSONB,
    created_at TIMESTAMP DEFAULT NOW()
  )`,
  // Patch columns individually in case table existed with partial schema
  `ALTER TABLE user_activity_telemetry ADD COLUMN IF NOT EXISTS click_timestamp BIGINT`,
  `ALTER TABLE user_activity_telemetry ADD COLUMN IF NOT EXISTS ip_hash VARCHAR(64)`,
  `ALTER TABLE user_activity_telemetry ADD COLUMN IF NOT EXISTS user_agent_hash VARCHAR(64)`,
  `ALTER TABLE user_activity_telemetry ADD COLUMN IF NOT EXISTS interaction_strength NUMERIC(4,2)`,

  // ── seat_categories table ──
  `CREATE TABLE IF NOT EXISTS seat_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID,
    name TEXT,
    price NUMERIC(10,2),
    total_seats INT,
    available_seats INT,
    created_at TIMESTAMP DEFAULT NOW()
  )`,
];

async function migrate() {
  console.log(`\n🔧 Running ${migrations.length} migration statements...\n`);
  let success = 0;
  let skipped = 0;
  let failed = 0;

  for (const sql of migrations) {
    const label = sql.trim().slice(0, 80).replace(/\s+/g, ' ');
    try {
      await pool.query(sql);
      success++;
      console.log(`  ✅ ${label}...`);
    } catch (err) {
      // Column/table already exists or other non-fatal schema issue
      if (err?.message?.includes('already exists')) {
        skipped++;
        console.log(`  ⏭️  ${label}... (already exists)`);
      } else {
        failed++;
        console.error(`  ❌ ${label}...`);
        console.error(`     ${err?.message || err}`);
      }
    }
  }

  console.log(`\n📊 Migration complete: ${success} applied, ${skipped} skipped, ${failed} failed\n`);
  await pool.end();
  process.exit(failed > 0 ? 1 : 0);
}

migrate().catch(err => {
  console.error('Migration crashed:', err);
  process.exit(1);
});

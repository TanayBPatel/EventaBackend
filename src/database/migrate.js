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

  // ── marketplace_listings: record buyer + payment for each resale ──
  `ALTER TABLE marketplace_listings ADD COLUMN IF NOT EXISTS buyer_id UUID REFERENCES users(id)`,
  `ALTER TABLE marketplace_listings ADD COLUMN IF NOT EXISTS payment_id VARCHAR(255)`,
  `ALTER TABLE marketplace_listings ADD COLUMN IF NOT EXISTS sold_at TIMESTAMP`,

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

  // ── Pillar 2 (PCCD) Research Schema ──
  `CREATE TABLE IF NOT EXISTS p2_runs (
    run_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID,
    name VARCHAR(150),
    data_origin_mix VARCHAR(100),
    config_json JSONB,
    git_commit VARCHAR(40),
    seed BIGINT,
    created_at TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS p2_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID REFERENCES p2_runs(run_id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    account_id UUID NOT NULL,
    session_id UUID,
    server_ts_ms BIGINT NOT NULL,
    t_rel_ms BIGINT NOT NULL,
    action_type VARCHAR(50) NOT NULL,
    resource_id VARCHAR(100),
    section_id VARCHAR(100),
    ip_hash VARCHAR(64),
    data_origin VARCHAR(30) NOT NULL,
    metadata JSONB,
    created_at TIMESTAMP DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_p2_actions_lookup ON p2_actions(run_id, event_id, t_rel_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_p2_actions_account ON p2_actions(run_id, account_id)`,

  `CREATE TABLE IF NOT EXISTS p2_pair_evidence (
    run_id UUID REFERENCES p2_runs(run_id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    account_u UUID NOT NULL,
    account_v UUID NOT NULL,
    n_trials INT NOT NULL DEFAULT 0,
    n_hits INT NOT NULL DEFAULT 0,
    ln_e NUMERIC(10, 4) NOT NULL DEFAULT 0,
    top_hits_json JSONB,
    updated_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (run_id, event_id, account_u, account_v)
  )`,

  `CREATE TABLE IF NOT EXISTS p2_alarms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID REFERENCES p2_runs(run_id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    account_id UUID NOT NULL,
    t_det_ms BIGINT NOT NULL,
    ln_e_coord NUMERIC(10, 4) NOT NULL,
    p_ind NUMERIC(6, 4),
    top_pairs_json JSONB,
    group_id UUID,
    created_at TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS p2_evidence_trace (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID REFERENCES p2_runs(run_id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    account_id UUID NOT NULL,
    t_rel_ms BIGINT NOT NULL,
    ln_e_coord NUMERIC(10, 4) NOT NULL,
    action_type VARCHAR(50),
    created_at TIMESTAMP DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_p2_trace_account ON p2_evidence_trace(run_id, event_id, account_id, t_rel_ms)`,

  `CREATE TABLE IF NOT EXISTS p2_outcomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID REFERENCES p2_runs(run_id) ON DELETE CASCADE,
    account_id UUID NOT NULL,
    event_id UUID,
    t_acq_ms BIGINT,
    enforcement_level VARCHAR(20) NOT NULL DEFAULT 'L0_ALLOW',
    blocked BOOLEAN NOT NULL DEFAULT FALSE,
    seats_requested INT DEFAULT 0,
    seats_denied INT DEFAULT 0,
    reasons JSONB,
    created_at TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS p2_labels (
    run_id UUID REFERENCES p2_runs(run_id) ON DELETE CASCADE,
    account_id UUID NOT NULL,
    label VARCHAR(20) NOT NULL,
    group_id UUID,
    attacker_class VARCHAR(50),
    params_json JSONB,
    created_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (run_id, account_id)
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

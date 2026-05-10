/**
 * Bot Detection Verification Script
 * Validates that the bot detection engine correctly identifies the seeded bot cluster
 */

import { analyzeBehavioralGraph } from '../utils/botDetectionEngine.js';
import { pool } from '../config/database.js';

async function verifyBotDetection() {
  console.log('\n🔍 Verifying Bot Detection Engine...\n');

  try {
    // First, verify the seeded data exists
    console.log('📊 Checking seeded data...');
    const telemetryCount = await pool.query(
      'SELECT COUNT(*) as count FROM user_activity_telemetry'
    );
    const totalRows = telemetryCount.rows[0].count;
    console.log(`   ✓ Total telemetry rows in database: ${totalRows}`);

    if (totalRows < 1000) {
      console.log('   ⚠️  Warning: Expected at least 1000 rows. Run npm run seed:research first.');
    }

    // Get bot cluster details (same IP hash, same event, <50ms window)
    const botClusterQuery = `
      SELECT 
        ip_hash,
        event_id,
        COUNT(*) as edge_count,
        COUNT(DISTINCT user_id) as user_count,
        MIN(click_timestamp) as earliest_ms,
        MAX(click_timestamp) as latest_ms
      FROM user_activity_telemetry
      GROUP BY ip_hash, event_id
      HAVING COUNT(*) > 10
      ORDER BY edge_count DESC
      LIMIT 5
    `;

    const botClusterCheck = await pool.query(botClusterQuery);
    const potentialBots = botClusterCheck.rows;
    
    console.log(`   ✓ Found ${potentialBots.length} potential bot clusters (edge_count > 10)`);
    if (potentialBots.length > 0) {
      console.log(`   ✓ Largest cluster: ${potentialBots[0].edge_count} interactions`);
    }

    // Run bot detection analysis
    console.log('\n🚀 Running Intent Score calculation...');
    const analysis = await analyzeBehavioralGraph();

    if (analysis.clusters.length === 0) {
      console.log('❌ No clusters found. Data may not be in the last 10 minutes.');
      process.exit(1);
    }

    console.log(`   ✓ Analyzed ${analysis.totalAnalyzed} telemetry interactions`);
    console.log(`   ✓ Found ${analysis.clusters.length} clusters`);

    // Check for bot clusters
    const botClusters = analysis.clusters.filter(c => c.intentScore > 0.8);
    
    console.log('\n📈 Analysis Results:');
    console.log('   Top 5 clusters by Intent Score:');
    
    analysis.clusters.slice(0, 5).forEach((cluster, idx) => {
      const status = cluster.intentScore > 0.8 ? '🤖 BOT' : '👤 NORMAL';
      console.log(
        `   ${idx + 1}. ${status} | Score: ${cluster.intentScore.toFixed(4)} | ` +
        `Users: ${cluster.userCount} | Events: ${cluster.eventCount} | Edges: ${cluster.edgeCount}`
      );
    });

    // Final validation
    console.log('\n✨ Verification Result:');
    if (botClusters.length > 0) {
      const maxScore = Math.max(...botClusters.map(c => c.intentScore));
      console.log(`✅ Detection Successful: Identified Bot Cluster with Intent Score > 0.8`);
      console.log(`   - Highest bot cluster score: ${maxScore.toFixed(6)}`);
      console.log(`   - Flagged users: ${analysis.flaggedUsers.length}`);
      console.log(`   - Bot clusters detected: ${botClusters.length}`);
      process.exit(0);
    } else {
      console.log('❌ Detection Failed: No clusters with Intent Score > 0.8');
      console.log('   Check if telemetry was inserted within the last 10 minutes.');
      process.exit(1);
    }
  } catch (err) {
    console.error('❌ Verification error:', err?.message || err);
    console.error(err);
    process.exit(1);
  }
}

verifyBotDetection();

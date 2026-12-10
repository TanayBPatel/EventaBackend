import { pool } from '../src/config/database.js';
import redis from '../src/config/redis.js';
import { reserveSeats } from '../src/modules/bookings/service.js';
import { evaluateBookingRisk } from '../src/utils/botDetectionEngine.js';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

async function runBotSimulation() {
  console.log(`\n${COLORS.bold}${COLORS.cyan}======================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.cyan}  PILLAR 2: BEHAVIORAL BOT DETECTION INTEGRATION TEST ${COLORS.reset}`);
  console.log(`${COLORS.cyan}  (Normal Traffic vs Bot Flood & Direct API Protection)${COLORS.reset}`);
  console.log(`${COLORS.cyan}======================================================${COLORS.reset}\n`);

  try {
    // 1. Get dedicated research test event & seat (fresh and future)
    const { seedResearchTestData } = await import('./seed_research_test_data.js');
    const fixture = await seedResearchTestData();
    const eventId = fixture.eventId;

    // Pick 2 users: one normal human, one designated bot
    const users = await pool.query(`SELECT id, email FROM users WHERE is_flagged_bot IS NOT TRUE LIMIT 2`);
    if (users.rows.length < 2) throw new Error('Need at least 2 users');

    const humanUser = users.rows[0];
    const botUser = users.rows[1];

    console.log(`👤 Human User: ${humanUser.email} (${humanUser.id})`);
    console.log(`🤖 Bot User:   ${botUser.email} (${botUser.id})\n`);

    // Clean telemetry table for this test user to have clean baseline
    await pool.query(`DELETE FROM user_activity_telemetry WHERE user_id = $1 OR user_id = $2`, [
      humanUser.id,
      botUser.id,
    ]);

    // 2. Simulate Normal Human Telemetry (Spaced out clicks, normal inter-arrival times > 2000ms)
    console.log(`📝 Recording normal human browsing telemetry (paced inter-arrival)...`);
    const now = Date.now();
    await pool.query(
      `INSERT INTO user_activity_telemetry (user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash)
       VALUES 
       ($1, $2, 'VIEW', $3, 'human_ip_1', 'chrome_win'),
       ($1, $2, 'CLICK', $4, 'human_ip_1', 'chrome_win'),
       ($1, $2, 'HOVER', $5, 'human_ip_1', 'chrome_win')`,
      [humanUser.id, eventId, now - 60000, now - 30000, now - 5000]
    );

    const humanRisk = await evaluateBookingRisk({
      userId: humanUser.id,
      eventId,
      ipHash: 'human_ip_1',
      userAgentHash: 'chrome_win',
    });

    console.log(`  Human Risk Assessment: Score=${humanRisk.riskScore}, Allowed=${humanRisk.allowed}`);
    if (humanRisk.allowed && humanRisk.riskScore < 0.3) {
      console.log(`  ${COLORS.green}✅ Normal human traffic passed without false positive.${COLORS.reset}`);
    } else {
      console.log(`  ${COLORS.red}❌ Unexpected false positive on human traffic.${COLORS.reset}`);
      process.exitCode = 1;
    }

    // 3. Simulate High-Frequency Coordinated Bot Telemetry (20 requests with sub-20ms interval)
    console.log(`\n🤖 Injecting coordinated bot cluster telemetry (sub-20ms bursts)...`);
    const botTelemetryValues = [];
    const botParams = [];
    let pIdx = 1;

    for (let i = 0; i < 20; i++) {
      botTelemetryValues.push(`($${pIdx++}, $${pIdx++}, 'CLICK', $${pIdx++}, 'bot_ip_shared', 'bot_agent_python')`);
      botParams.push(botUser.id, eventId, now - 1000 + i * 15); // 15ms apart
    }

    await pool.query(
      `INSERT INTO user_activity_telemetry (user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash)
       VALUES ${botTelemetryValues.join(', ')}`,
      botParams
    );

    const botRisk = await evaluateBookingRisk({
      userId: botUser.id,
      eventId,
      ipHash: 'bot_ip_shared',
      userAgentHash: 'bot_agent_python',
    });

    console.log(`  Bot Risk Assessment: Score=${botRisk.riskScore}, Allowed=${botRisk.allowed}, Reasons=[${botRisk.reasons.join(', ')}]`);
    if (!botRisk.allowed && botRisk.riskScore >= 0.8) {
      console.log(`  ${COLORS.green}✅ Bot pattern successfully flagged with explainable signals (True Positive).${COLORS.reset}`);
    } else {
      console.log(`  ${COLORS.red}❌ Bot detection failed to flag high-frequency cluster.${COLORS.reset}`);
      process.exitCode = 1;
    }

    // 4. Test In-Path Booking Enforcement (Direct API call must be rejected)
    console.log(`\n🛡️ Testing In-Path Booking Enforcement via direct service invocation...`);
    const validSeatId = fixture.seats[0].id;
    try {
      await reserveSeats(botUser.id, eventId, [validSeatId], {
        ipHash: 'bot_ip_shared',
        userAgentHash: 'bot_agent_python',
      });
      console.log(`  ${COLORS.red}❌ FAILURE: Bot was allowed to book tickets!${COLORS.reset}`);
      process.exitCode = 1;
    } catch (err) {
      if (err.statusCode === 403 && err.message.includes('Automated activity detected')) {
        console.log(`  ${COLORS.green}✅ SUCCESS: Bot reservation blocked in-path (403 Forbidden): "${err.message}"${COLORS.reset}`);
      } else {
        console.log(`  ${COLORS.red}❌ Unexpected error caught:${COLORS.reset}`, err.message);
        process.exitCode = 1;
      }
    }

    if (process.exitCode) {
      console.log(`\n${COLORS.bold}${COLORS.red}❌ PILLAR 2 INTEGRATION TEST FAILED${COLORS.reset}\n`);
    } else {
      console.log(`\n${COLORS.bold}${COLORS.green}✅ PILLAR 2 INTEGRATION TEST COMPLETED SUCCESSFULLY${COLORS.reset}\n`);
    }
  } catch (err) {
    console.error(`${COLORS.red}Bot simulation failed:${COLORS.reset}`, err);
    process.exitCode = 1;
  } finally {
    await pool.end();
    await redis.quit();
  }
}

// BullMQ's Redis connection keeps the loop alive; exit with process.exitCode.
runBotSimulation().finally(() => setTimeout(() => process.exit(), 100));

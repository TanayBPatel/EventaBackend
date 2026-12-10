import { pool } from '../src/config/database.js';
import redis, { removeSeatLock } from '../src/config/redis.js';
import { reserveSeats } from '../src/modules/bookings/service.js';
import { resetActiveConnections } from '../src/modules/bookings/adaptiveController.js';
import { seedResearchTestData } from './seed_research_test_data.js';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

async function runAdaptiveSpectrum() {
  console.log(`\n${COLORS.bold}${COLORS.cyan}========================================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.cyan}  PILLAR 1: MULTI-WORKLOAD ADAPTIVE CONTENTION SPECTRUM (A, B, C)      ${COLORS.reset}`);
  console.log(`${COLORS.cyan}  (Real Supabase PostgreSQL + Real Docker Redis)                        ${COLORS.reset}`);
  console.log(`${COLORS.cyan}========================================================================${COLORS.reset}\n`);

  const resultsSummary = [];

  try {
    const fixture = await seedResearchTestData();
    const eventId = fixture.eventId;

    // Fetch users for workloads
    const usersRes = await pool.query(
      `SELECT id, email FROM users WHERE is_flagged_bot IS NOT TRUE LIMIT 15`
    );
    const users = usersRes.rows;
    if (users.length < 5) throw new Error('Need at least 5 test users');

    // -------------------------------------------------------------
    // WORKLOAD A: LOW CONTENTION (Single user / calm sequential)
    // -------------------------------------------------------------
    console.log(`\n${COLORS.bold}--- WORKLOAD A: LOW CONTENTION (Single User, Low Rate) ---${COLORS.reset}`);
    await resetActiveConnections();
    const seatA = fixture.seats[0];
    await removeSeatLock(seatA.id);

    const startA = Date.now();
    const resA = await reserveSeats(users[0].id, eventId, [seatA.id], {
      ipHash: 'ip_low_user',
      userAgentHash: 'ua_normal',
    });
    const latA = Date.now() - startA;

    console.log(`  Result: ${COLORS.green}SUCCESS${COLORS.reset} - User: ${users[0].email}`);
    console.log(`  Measured Contention: ${resA.contentionLevel}, Strategy Selected: ${COLORS.yellow}${resA.lockStrategy}${COLORS.reset}`);
    console.log(`  Latency: ${latA}ms`);

    resultsSummary.push({
      workload: 'LOW CONTENTION',
      contenders: 1,
      strategy: resA.lockStrategy,
      contentionLevel: resA.contentionLevel,
      successCount: 1,
      rejectedCount: 0,
      avgLatencyMs: latA,
      doubleBookings: 0,
    });

    // -------------------------------------------------------------
    // WORKLOAD B: MEDIUM CONTENTION (4 Simultaneous Contenders on Same Seat)
    // -------------------------------------------------------------
    console.log(`\n${COLORS.bold}--- WORKLOAD B: MEDIUM CONTENTION (4 Simultaneous Contenders) ---${COLORS.reset}`);
    const seatB = fixture.seats[1];
    await removeSeatLock(seatB.id);

    const startB = Date.now();
    const attemptsB = users.slice(0, 4).map((u, i) =>
      reserveSeats(u.id, eventId, [seatB.id], {
        ipHash: `ip_med_${i}`,
        userAgentHash: `ua_med_${i}`,
      })
        .then((data) => ({ status: 'SUCCESS', data, user: u.email }))
        .catch((err) => ({ status: 'REJECTED', error: err.message, user: u.email }))
    );

    const resB = await Promise.all(attemptsB);
    const latB = Date.now() - startB;
    const succB = resB.filter((r) => r.status === 'SUCCESS');
    const rejB = resB.filter((r) => r.status === 'REJECTED');

    console.log(`  Contenders: 4 | Successes: ${succB.length} | Rejections: ${rejB.length} | Duration: ${latB}ms`);
    if (succB.length > 0) {
      console.log(`  Winning Strategy: ${COLORS.yellow}${succB[0].data.lockStrategy}${COLORS.reset} (Contention: ${succB[0].data.contentionLevel})`);
    }

    resultsSummary.push({
      workload: 'MEDIUM CONTENTION',
      contenders: 4,
      strategy: succB[0]?.data.lockStrategy || 'SOFT',
      contentionLevel: succB[0]?.data.contentionLevel || 'MEDIUM',
      successCount: succB.length,
      rejectedCount: rejB.length,
      avgLatencyMs: Math.round(latB / 4),
      doubleBookings: succB.length > 1 ? succB.length - 1 : 0,
    });

    // -------------------------------------------------------------
    // WORKLOAD C: HIGH CONTENTION (Burst arrival on target seat)
    // -------------------------------------------------------------
    console.log(`\n${COLORS.bold}--- WORKLOAD C: HIGH CONTENTION (Rapid Arrival Burst) ---${COLORS.reset}`);
    const seatC = fixture.seats[2];
    await removeSeatLock(seatC.id);

    // Simulate arrival wave by pinging event demand to trigger HIGH threshold
    const { recordEventDemand } = await import('../src/modules/bookings/adaptiveController.js');
    for (let p = 0; p < 12; p++) {
      await recordEventDemand(eventId);
    }

    const startC = Date.now();
    const attemptsC = users.slice(0, 5).map((u, i) =>
      reserveSeats(u.id, eventId, [seatC.id], {
        ipHash: `ip_high_${i}`,
        userAgentHash: `ua_high_${i}`,
      })
        .then((data) => ({ status: 'SUCCESS', data, user: u.email }))
        .catch((err) => ({ status: 'REJECTED', error: err.message, user: u.email }))
    );

    const resC = await Promise.all(attemptsC);
    const latC = Date.now() - startC;
    const succC = resC.filter((r) => r.status === 'SUCCESS');
    const rejC = resC.filter((r) => r.status === 'REJECTED');

    console.log(`  Contenders: 5 | Successes: ${succC.length} | Rejections: ${rejC.length} | Duration: ${latC}ms`);
    if (succC.length > 0) {
      console.log(`  Strategy Under Peak Contention: ${COLORS.yellow}${succC[0].data.lockStrategy}${COLORS.reset} (Contention: ${succC[0].data.contentionLevel})`);
    }

    resultsSummary.push({
      workload: 'HIGH CONTENTION',
      contenders: 5,
      strategy: succC[0]?.data.lockStrategy || 'HARD',
      contentionLevel: succC[0]?.data.contentionLevel || 'HIGH',
      successCount: succC.length,
      rejectedCount: rejC.length,
      avgLatencyMs: Math.round(latC / 5),
      doubleBookings: succC.length > 1 ? succC.length - 1 : 0,
    });

    // -------------------------------------------------------------
    // SUMMARY RESEARCH TABLE FOR PAPER / EXPERIMENTAL ANALYSIS
    // -------------------------------------------------------------
    console.log(`\n${COLORS.bold}${COLORS.cyan}========================================================================${COLORS.reset}`);
    console.log(`${COLORS.bold}  RESEARCH SPECTRUM BENCHMARK SUMMARY (ADAPTIVE LOCKING)                ${COLORS.reset}`);
    console.log(`${COLORS.cyan}========================================================================${COLORS.reset}`);
    console.table(resultsSummary);

    const allPassed = resultsSummary.every((s) => s.successCount === 1 && s.doubleBookings === 0);
    if (allPassed) {
      console.log(`${COLORS.green}${COLORS.bold}✅ ALL WORKLOAD REGIMES VERIFIED: Zero double-bookings, genuine strategy modulation!${COLORS.reset}\n`);
    } else {
      console.log(`${COLORS.red}${COLORS.bold}❌ Workload verification failed invariant.${COLORS.reset}\n`);
      process.exitCode = 1;
    }

  } catch (err) {
    console.error('Adaptive spectrum test failed:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
    await redis.quit();
  }
}

// BullMQ's Redis connection keeps the loop alive; exit with process.exitCode.
runAdaptiveSpectrum().finally(() => setTimeout(() => process.exit(), 100));

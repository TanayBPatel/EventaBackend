import { pool } from '../src/config/database.js';
import redis, { removeSeatLock } from '../src/config/redis.js';
import { reserveSeats } from '../src/modules/bookings/service.js';
import { resetActiveConnections, getRecentLockingMetrics } from '../src/modules/bookings/adaptiveController.js';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

async function runConcurrencyExperiment() {
  console.log(`\n${COLORS.bold}${COLORS.cyan}======================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.cyan}  PILLAR 1: CONTROLLED CONTENTION & CONCURRENCY TEST  ${COLORS.reset}`);
  console.log(`${COLORS.cyan}  (Real Supabase PostgreSQL + Real Docker Redis)      ${COLORS.reset}`);
  console.log(`${COLORS.cyan}======================================================${COLORS.reset}\n`);

  try {
    await resetActiveConnections();

    // 1. Pick the dedicated research test event (fresh and safely in future)
    const { seedResearchTestData } = await import('./seed_research_test_data.js');
    const fixture = await seedResearchTestData();

    const eventId = fixture.eventId;
    console.log(`📌 Target Dedicated Event: "${fixture.eventTitle}" (${eventId})`);
    console.log(`🕒 Event Start Date:      ${fixture.startDate}`);

    // Pick 1 available seat from the dedicated research event
    const seatRes = await pool.query(
      `SELECT id, seat_number, status 
       FROM seats 
       WHERE event_id = $1 AND status = 'AVAILABLE' 
       ORDER BY seat_number ASC
       LIMIT 1`,
      [eventId]
    );

    if (seatRes.rows.length === 0) {
      throw new Error('No available seats found in research test fixture');
    }

    const targetSeat = seatRes.rows[0];
    console.log(`💺 Target Seat for Contention Race: ${targetSeat.seat_number} (${targetSeat.id})\n`);

    // Clean any prior Redis lock on this seat
    await removeSeatLock(targetSeat.id);

    // Fetch 5 distinct real users from database
    const usersRes = await pool.query(
      `SELECT id, email FROM users WHERE is_flagged_bot IS NOT TRUE LIMIT 5`
    );

    if (usersRes.rows.length < 2) {
      throw new Error('Need at least 2 non-bot users in DB to race');
    }

    const racingUsers = usersRes.rows;
    const N = racingUsers.length;
    console.log(`🚀 Launching ${N} SIMULTANEOUS booking attempts for the EXACT SAME seat...`);

    const startTime = Date.now();
    const attempts = racingUsers.map((user, idx) => {
      return reserveSeats(user.id, eventId, [targetSeat.id], {
        ipHash: `race_ip_${idx}`,
        userAgentHash: `ua_${idx}`,
      })
        .then((res) => ({ status: 'SUCCESS', userId: user.id, email: user.email, data: res }))
        .catch((err) => ({ status: 'FAILED', userId: user.id, email: user.email, error: err.message }));
    });

    const results = await Promise.all(attempts);
    const duration = Date.now() - startTime;

    const successes = results.filter((r) => r.status === 'SUCCESS');
    const failures = results.filter((r) => r.status === 'FAILED');

    console.log(`\n${COLORS.bold}--- EXPERIMENTAL RESULTS ---${COLORS.reset}`);
    console.log(`Total Simultaneous Contenders: ${N}`);
    console.log(`Elapsed Race Time:             ${duration}ms`);
    console.log(`Successful Bookings:           ${COLORS.green}${successes.length}${COLORS.reset}`);
    console.log(`Rejected (409 Conflict):       ${COLORS.yellow}${failures.length}${COLORS.reset}`);

    results.forEach((r, i) => {
      if (r.status === 'SUCCESS') {
        console.log(`  [User ${i + 1}] ${COLORS.green}✅ WON LOCK${COLORS.reset} - ${r.email} (Strategy: ${r.data.lockStrategy}, Contention: ${r.data.contentionLevel})`);
      } else {
        console.log(`  [User ${i + 1}] ${COLORS.red}❌ REJECTED${COLORS.reset} - ${r.email} (${r.error})`);
      }
    });

    // 2. Database Invariant Assertion:
    console.log(`\n${COLORS.bold}--- INVARIANT INTEGRITY AUDIT ---${COLORS.reset}`);
    const checkSeat = await pool.query(
      `SELECT id, seat_number, status, locked_by FROM seats WHERE id = $1`,
      [targetSeat.id]
    );

    const seatState = checkSeat.rows[0];
    console.log(`DB Seat State: status=${seatState.status}, locked_by=${seatState.locked_by}`);

    if (successes.length === 1 && failures.length === N - 1) {
      console.log(`${COLORS.green}${COLORS.bold}✅ ACCEPTANCE TEST PASSED: Exactly 1 winner, 0 double bookings!${COLORS.reset}`);
    } else {
      console.log(`${COLORS.red}${COLORS.bold}❌ ACCEPTANCE TEST FAILED: Expected 1 success, got ${successes.length}${COLORS.reset}`);
      process.exitCode = 1;
    }

    // 3. Inspect Recorded Metrics in Redis:
    const recentMetrics = await getRecentLockingMetrics(5);
    console.log(`\n${COLORS.cyan}Recorded Research Metrics in Redis (Latest ${recentMetrics.length}):${COLORS.reset}`);
    recentMetrics.forEach((m) => {
      console.log(`  - Strategy=${m.strategy}, Contention=${m.contentionLevel}, RedisLock=${m.redisLockResult}, Latency=${m.bookingLatencyMs}ms, Status=${m.status}`);
    });

  } catch (err) {
    console.error(`${COLORS.red}Experiment failed:${COLORS.reset}`, err);
    process.exitCode = 1;
  } finally {
    await pool.end();
    await redis.quit();
  }
}

runConcurrencyExperiment().then(() => {
  // Use process.exitCode (set to 1 on failure); BullMQ/Redis handles keep the loop alive.
  setTimeout(() => process.exit(), 100);
}).catch(err => {
  console.error(err);
  process.exit(1);
});

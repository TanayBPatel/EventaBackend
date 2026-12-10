import { pool } from '../src/config/database.js';
import { generateSharedSecretSeed, generateTOTP } from '../src/utils/totpGenerator.js';
import { validateQRCode, markTicketAsUsed } from '../src/modules/scan/service.js';
import { seedResearchTestData } from './seed_research_test_data.js';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

async function runQRIntegrationSuite() {
  console.log(`\n${COLORS.bold}${COLORS.cyan}========================================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.cyan}  PILLAR 3: TIME-SLICED DYNAMIC QR & TICKET LIFECYCLE INTEGRATION TEST ${COLORS.reset}`);
  console.log(`${COLORS.cyan}  (Real Supabase PostgreSQL Database)                                   ${COLORS.reset}`);
  console.log(`${COLORS.cyan}========================================================================${COLORS.reset}\n`);

  try {
    const fixture = await seedResearchTestData();
    const eventId = fixture.eventId;

    // Fetch user and organizer
    const userRes = await pool.query(`SELECT id FROM users LIMIT 1`);
    const userId = userRes.rows[0].id;
    const scannerId = userId; // organizer/scanner

    // 1. Create a fresh ticket in Supabase for testing
    const seed = generateSharedSecretSeed();
    const onlineToken = `ONLINE_TOKEN_${Date.now()}`;
    const targetSeat = fixture.seats[10];

    // Create a dummy booking for foreign key constraint
    const bookingRes = await pool.query(
      `INSERT INTO bookings (user_id, event_id, total_amount, status)
       VALUES ($1, $2, 50.00, 'CONFIRMED')
       RETURNING id`,
      [userId, eventId]
    );
    const bookingId = bookingRes.rows[0].id;

    // Create ticket in ACTIVE & LOCKED state (with shared_secret_seed)
    const ticketRes = await pool.query(
      `INSERT INTO tickets (
        booking_id, user_id, event_id, seat_id, ticket_number, 
        status, is_locked, qr_payload, qr_code, shared_secret_seed
      ) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', true, $6, 'data:image/png;base64,placeholder', $7)
      RETURNING id, ticket_number`,
      [bookingId, userId, eventId, targetSeat.id, `TICK-${Date.now()}`, onlineToken, seed]
    );

    const ticket = ticketRes.rows[0];
    const ticketId = ticket.id;
    console.log(`🎟️ Created Test Ticket: ${ticket.ticket_number} (${ticketId})`);

    // ---------------------------------------------------------
    // TEST 1: ONLINE MODE VALIDATION (Server-signed static token)
    // ---------------------------------------------------------
    console.log(`\n1️⃣ Testing Online Mode Validation (Server-signed token)...`);
    const onlineRes = await validateQRCode(onlineToken, eventId, scannerId);
    if (onlineRes.valid && onlineRes.mode === 'ONLINE') {
      console.log(`  ${COLORS.green}✅ Online validation passed.${COLORS.reset}`);
    } else {
      throw new Error(`Online validation failed: ${JSON.stringify(onlineRes)}`);
    }

    // ---------------------------------------------------------
    // TEST 2: OFFLINE TIME-SLICED ROTATING TOTP (Current Window Offset 0)
    // ---------------------------------------------------------
    console.log(`\n2️⃣ Testing Offline Rotating TOTP Mode (Current window offset 0)...`);
    const now = Date.now();
    const { totp: currentTotp, nextRotationIn } = generateTOTP(seed, now);
    const payloadCurrent = `${ticketId}:${currentTotp}`;

    const offlineRes = await validateQRCode(payloadCurrent, eventId, scannerId);
    if (offlineRes.valid && offlineRes.mode === 'OFFLINE' && offlineRes.windowOffset === 0) {
      console.log(`  ${COLORS.green}✅ Valid current TOTP accepted (next rotation in ${nextRotationIn}s).${COLORS.reset}`);
    } else {
      throw new Error(`Current TOTP validation failed: ${JSON.stringify(offlineRes)}`);
    }

    // ---------------------------------------------------------
    // TEST 3: OFFLINE TOTP ALLOWABLE BOUNDARY SKEW (-1 window offset)
    // ---------------------------------------------------------
    console.log(`\n3️⃣ Testing Allowable Boundary Skew (-1 window = 15s ago)...`);
    const pastTotp = generateTOTP(seed, now - 15000).totp;
    const payloadSkew = `${ticketId}:${pastTotp}`;
    const skewRes = await validateQRCode(payloadSkew, eventId, scannerId);
    if (skewRes.valid && skewRes.windowOffset === -1) {
      console.log(`  ${COLORS.green}✅ Clock skew boundary (-1 window) correctly accepted.${COLORS.reset}`);
    } else {
      throw new Error(`Skew validation failed: ${JSON.stringify(skewRes)}`);
    }

    // ---------------------------------------------------------
    // TEST 4: EXPIRED TOTP REJECTION (> 30s past)
    // ---------------------------------------------------------
    console.log(`\n4️⃣ Testing Expired TOTP Rejection (45s past)...`);
    const expiredTotp = generateTOTP(seed, now - 45000).totp;
    const payloadExpired = `${ticketId}:${expiredTotp}`;
    const expiredRes = await validateQRCode(payloadExpired, eventId, scannerId);
    if (!expiredRes.valid && expiredRes.reason === 'INVALID_TOTP') {
      console.log(`  ${COLORS.green}✅ Expired TOTP rejected with INVALID_TOTP.${COLORS.reset}`);
    } else {
      throw new Error(`Expired TOTP was unexpectedly accepted: ${JSON.stringify(expiredRes)}`);
    }

    // ---------------------------------------------------------
    // TEST 5: TAMPERED PAYLOAD REJECTION
    // ---------------------------------------------------------
    console.log(`\n5️⃣ Testing Tampered / Fake TOTP Rejection...`);
    const payloadTampered = `${ticketId}:999888`;
    const tamperedRes = await validateQRCode(payloadTampered, eventId, scannerId);
    if (!tamperedRes.valid && tamperedRes.reason === 'INVALID_TOTP') {
      console.log(`  ${COLORS.green}✅ Tampered TOTP rejected with INVALID_TOTP.${COLORS.reset}`);
    } else {
      throw new Error(`Tampered payload unexpectedly accepted`);
    }

    // ---------------------------------------------------------
    // TEST 6: UNLOCKED TICKET REJECTION
    // ---------------------------------------------------------
    console.log(`\n6️⃣ Testing Unlocked (NOT_LOCKED) Ticket State Rejection...`);
    const unlockedRes = await pool.query(
      `INSERT INTO tickets (
        booking_id, user_id, event_id, seat_id, ticket_number, 
        status, is_locked, qr_payload, qr_code, shared_secret_seed
      ) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', false, $6, 'data:image/png;base64,unlocked', $7)
      RETURNING id`,
      [bookingId, userId, eventId, fixture.seats[11].id, `TICK-UNLOCKED-${Date.now()}`, `TOKEN_UNLOCKED_${Date.now()}`, seed]
    );
    const unlockedTicketId = unlockedRes.rows[0].id;
    const unlockedTotp = generateTOTP(seed, Date.now()).totp;
    const unlockedPayload = `${unlockedTicketId}:${unlockedTotp}`;
    const unlockedValidation = await validateQRCode(unlockedPayload, eventId, scannerId);
    if (!unlockedValidation.valid && unlockedValidation.reason === 'NOT_LOCKED') {
      console.log(`  ${COLORS.green}✅ Unlocked ticket rejected with NOT_LOCKED.${COLORS.reset}`);
    } else {
      throw new Error(`Unlocked ticket was not rejected: ${JSON.stringify(unlockedValidation)}`);
    }

    // ---------------------------------------------------------
    // TEST 7: SCAN ENTRY & DOUBLE ENTRY REJECTION (ALREADY_USED)
    // ---------------------------------------------------------
    console.log(`\n7️⃣ Testing Ticket Admission Scan & Anti-Double-Entry Protection...`);
    // First Scan: Admission Granted
    const scanResult = await markTicketAsUsed(payloadCurrent, eventId, scannerId);
    if (scanResult.status === 'USED' || scanResult.id === ticketId) {
      console.log(`  ${COLORS.green}✅ First Scan Admission: GRANTED. Ticket marked as USED.${COLORS.reset}`);
    } else {
      throw new Error(`Mark used failed: ${JSON.stringify(scanResult)}`);
    }

    // Second Scan Attempt: MUST BE HARD-BLOCKED
    try {
      await validateQRCode(payloadCurrent, eventId, scannerId);
      throw new Error('Double entry was NOT blocked by validateQRCode!');
    } catch (err) {
      if (err.message.includes('TICKET ALREADY SCANNED') || err.statusCode === 403) {
        console.log(`  ${COLORS.green}✅ Reused Ticket Hard Block: REJECTED (403 "${err.message}").${COLORS.reset}`);
      } else {
        throw err;
      }
    }

    console.log(`\n${COLORS.bold}${COLORS.green}✅ PILLAR 3 TIME-SLICED QR VALIDATION SUITE PASSED COMPLETELY!${COLORS.reset}\n`);
  } catch (err) {
    console.error(`${COLORS.red}Pillar 3 test suite failed:${COLORS.reset}`, err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

// BullMQ's Redis connection keeps the loop alive; exit with process.exitCode.
runQRIntegrationSuite().finally(() => setTimeout(() => process.exit(), 100));

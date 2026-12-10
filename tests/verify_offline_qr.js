/**
 * Comprehensive Offline & Online QR Verification Suite
 * 
 * Verifies:
 *   1. Normal Online QR generation & scanning (Server-signed token)
 *   2. Offline QR generation using cached shared secret seed without backend
 *   3. Expected format: `${ticketId}:${6-digit TOTP}`
 *   4. Time-slice rotation: QR code changes across 15s time windows
 *   5. Valid offline QR verified and accepted (Window Offset 0)
 *   6. Clock skew tolerance: -1 window offset (15s ago) accepted
 *   7. Expired QR rejection (>30s past rejected with INVALID_TOTP)
 *   8. Tampered QR code rejection (modified digits rejected with INVALID_TOTP)
 *   9. Wrong seed rejection (TOTP from different seed rejected)
 *  10. Anti-replay prevention: Ticket marked USED cannot be rescanned
 *  11. 24-hour event availability gate: Preserved and enforced
 * 
 * Usage: node tests/verify_offline_qr.js
 */

import { pool } from '../src/config/database.js';
import redis from '../src/config/redis.js';
import { generateSharedSecretSeed, generateTOTP } from '../src/utils/totpGenerator.js';
import { validateQRCode, markTicketAsUsed } from '../src/modules/scan/service.js';
import { getTicketQRCode } from '../src/modules/tickets/service.js';
import { seedResearchTestData } from './seed_research_test_data.js';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

async function runOfflineQRVerification() {
  console.log(`\n${COLORS.bold}${COLORS.cyan}========================================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.cyan}  OFFLINE QR VERIFICATION & DYNAMIC TOTP SECURITY SUITE                 ${COLORS.reset}`);
  console.log(`${COLORS.cyan}========================================================================${COLORS.reset}\n`);

  const client = await pool.connect();
  let passedCount = 0;
  let totalTests = 10;

  try {
    const fixture = await seedResearchTestData();
    const eventId = fixture.eventId;

    // Fetch scanner and test user
    const userRes = await client.query(`SELECT id FROM users LIMIT 1`);
    const userId = userRes.rows[0].id;
    const scannerId = userId;

    // Create a confirmed booking fixture
    const bookingRes = await client.query(
      `INSERT INTO bookings (user_id, event_id, total_amount, status)
       VALUES ($1, $2, 50.00, 'CONFIRMED')
       RETURNING id`,
      [userId, eventId]
    );
    const bookingId = bookingRes.rows[0].id;

    // Generate shared secret seed securely on backend
    const seed = generateSharedSecretSeed();
    const onlineServerToken = `ONLINE_SIGNED_${Date.now()}_${Math.random()}`;

    // Create locked active ticket with seed
    const ticketRes = await client.query(
      `INSERT INTO tickets (
        booking_id, user_id, event_id, seat_id, ticket_number,
        status, is_locked, qr_payload, qr_code, shared_secret_seed, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', true, $6, 'data:image/png;base64,demo_qr', $7, NOW())
      RETURNING id, ticket_number`,
      [bookingId, userId, eventId, fixture.seats[5].id, `TICK-QR-${Date.now()}`, onlineServerToken, seed]
    );
    const ticket = ticketRes.rows[0];
    const ticketId = ticket.id;

    console.log(`🎟️ Created Test Ticket: ${ticket.ticket_number} (${ticketId})`);
    console.log(`🔑 Secure Shared Secret Seed: ${seed.slice(0, 8)}... (16-byte entropy)\n`);

    // -------------------------------------------------------------
    // TEST 1: Normal Online QR Validation (Server-Signed Token)
    // -------------------------------------------------------------
    console.log(`1️⃣ [Online Mode] Verifying server-signed static QR validation...`);
    const onlineCheck = await validateQRCode(onlineServerToken, eventId, scannerId);
    if (onlineCheck.valid && onlineCheck.mode === 'ONLINE') {
      console.log(`   ${COLORS.green}✅ TEST 1 PASSED: Online mode successfully validated.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 1 FAILED: ${JSON.stringify(onlineCheck)}`);
    }

    // -------------------------------------------------------------
    // TEST 2: Genuine Client-Side WebCrypto Offline Generation (Zero Server Calls)
    // -------------------------------------------------------------
    console.log(`\n2️⃣ [Offline Mode] Generating dynamic QR via Client WebCrypto from cached seed (Zero API calls)...`);
    const now = Date.now();

    // Pure client WebCrypto execution identical to EventaFrontend/src/utils/totpGenerator.js
    const generateClientWebCryptoTOTP = async (secretHex, timestampMs) => {
      const unixSeconds = Math.floor(timestampMs / 1000);
      const counter = Math.floor(unixSeconds / 15);
      const keyBytes = new Uint8Array(secretHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
      const buffer = new ArrayBuffer(8);
      const view = new DataView(buffer);
      view.setUint32(0, Math.floor(counter / 0x100000000), false);
      view.setUint32(4, counter % 0x100000000, false);

      const subtle = globalThis.crypto?.subtle || (await import('node:crypto')).webcrypto.subtle;
      const key = await subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
      const hashBuffer = await subtle.sign('HMAC', key, buffer);
      const hash = new Uint8Array(hashBuffer);
      const offset = hash[hash.length - 1] & 0x0f;
      const code = (((hash[offset] & 0x7f) << 24) | ((hash[offset + 1] & 0xff) << 16) | ((hash[offset + 2] & 0xff) << 8) | (hash[offset + 3] & 0xff)) % 1000000;
      return String(code).padStart(6, '0');
    };

    const clientTotp = await generateClientWebCryptoTOTP(seed, now);
    const offlinePayload = `${ticketId}:${clientTotp}`;

    const isValidFormat = new RegExp(`^${ticketId}:\\d{6}$`).test(offlinePayload);
    if (isValidFormat) {
      console.log(`   Client WebCrypto Generated: "${offlinePayload}" (UUID + 6-digit TOTP)`);
      console.log(`   ${COLORS.green}✅ TEST 2 PASSED: Genuine client WebCrypto generation succeeded without backend.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 2 FAILED: Format invalid "${offlinePayload}"`);
    }

    // -------------------------------------------------------------
    // TEST 3: Time-slice Window Rotation
    // -------------------------------------------------------------
    console.log(`\n3️⃣ [Rotation] Testing 15-second time slice rotation...`);
    const timeT0 = now;
    const timeT1 = now + 16000; // 16s later = strictly next window
    const totpT0 = generateTOTP(seed, timeT0).totp;
    const totpT1 = generateTOTP(seed, timeT1).totp;

    if (totpT0 !== totpT1) {
      console.log(`   Window T0 (${totpT0}) -> Window T1 (${totpT1})`);
      console.log(`   ${COLORS.green}✅ TEST 3 PASSED: TOTP dynamically rotates across 15s window boundary.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 3 FAILED: TOTP did not rotate across 16s window boundary`);
    }

    // -------------------------------------------------------------
    // TEST 4: Valid Current Offline QR Validation (Offset 0)
    // -------------------------------------------------------------
    console.log(`\n4️⃣ [Offline Scan] Scanning valid current offline QR code...`);
    const currentOfflineValidation = await validateQRCode(offlinePayload, eventId, scannerId);
    if (currentOfflineValidation.valid && currentOfflineValidation.mode === 'OFFLINE' && currentOfflineValidation.windowOffset === 0) {
      console.log(`   ${COLORS.green}✅ TEST 4 PASSED: Valid current offline TOTP accepted (Offset: 0).${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 4 FAILED: ${JSON.stringify(currentOfflineValidation)}`);
    }

    // -------------------------------------------------------------
    // TEST 5: Clock Skew Tolerance Boundary (-1 Window Offset)
    // -------------------------------------------------------------
    console.log(`\n5️⃣ [Clock Skew] Verifying -1 window offset tolerance (15s clock drift)...`);
    const pastTotp = generateTOTP(seed, now - 15000).totp;
    const skewPayload = `${ticketId}:${pastTotp}`;
    const skewValidation = await validateQRCode(skewPayload, eventId, scannerId);

    if (skewValidation.valid && skewValidation.windowOffset === -1) {
      console.log(`   ${COLORS.green}✅ TEST 5 PASSED: -1 window clock drift allowed without false reject.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 5 FAILED: Skew rejected: ${JSON.stringify(skewValidation)}`);
    }

    // -------------------------------------------------------------
    // TEST 6: Expired TOTP Rejection (> 30s Past)
    // -------------------------------------------------------------
    console.log(`\n6️⃣ [Expired QR] Verifying stale/expired QR code is strictly rejected...`);
    const staleTotp = generateTOTP(seed, now - 45000).totp; // 3 windows ago
    const stalePayload = `${ticketId}:${staleTotp}`;
    const staleValidation = await validateQRCode(stalePayload, eventId, scannerId);

    if (!staleValidation.valid && staleValidation.reason === 'INVALID_TOTP') {
      console.log(`   ${COLORS.green}✅ TEST 6 PASSED: Stale QR (45s past) rejected with INVALID_TOTP.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 6 FAILED: Stale QR was unexpectedly accepted!`);
    }

    // -------------------------------------------------------------
    // TEST 7: Tampered QR Code Rejection
    // -------------------------------------------------------------
    console.log(`\n7️⃣ [Tampering] Verifying altered digits are rejected...`);
    const tamperedPayload = `${ticketId}:888999`;
    const tamperedValidation = await validateQRCode(tamperedPayload, eventId, scannerId);

    if (!tamperedValidation.valid && tamperedValidation.reason === 'INVALID_TOTP') {
      console.log(`   ${COLORS.green}✅ TEST 7 PASSED: Tampered payload rejected with INVALID_TOTP.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 7 FAILED: Tampered payload was accepted!`);
    }

    // -------------------------------------------------------------
    // TEST 8: Wrong Seed / Fake Secret Rejection
    // -------------------------------------------------------------
    console.log(`\n8️⃣ [Fake Seed] Verifying TOTP generated with alien seed is rejected...`);
    const alienSeed = generateSharedSecretSeed();
    const alienTotp = generateTOTP(alienSeed, now).totp;
    const alienPayload = `${ticketId}:${alienTotp}`;
    const alienValidation = await validateQRCode(alienPayload, eventId, scannerId);

    if (!alienValidation.valid && alienValidation.reason === 'INVALID_TOTP') {
      console.log(`   ${COLORS.green}✅ TEST 8 PASSED: Alien seed rejected with INVALID_TOTP.${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 8 FAILED: Alien seed was accepted!`);
    }

    // -------------------------------------------------------------
    // TEST 9: Anti-Replay: Mark Ticket as USED and Reject Subsequent Scans
    // -------------------------------------------------------------
    console.log(`\n9️⃣ [Anti-Replay] Marking ticket USED and testing replay prevention...`);
    await markTicketAsUsed(offlinePayload, eventId, scannerId);

    // Attempt scan with valid current TOTP
    let replayBlocked = false;
    try {
      const res = await validateQRCode(offlinePayload, eventId, scannerId);
      if (!res.valid && (res.reason === 'ALREADY_USED' || res.reason === 'USED')) {
        replayBlocked = true;
      }
    } catch (err) {
      if (err.statusCode === 403 && (err.message.includes('ALREADY SCANNED') || err.message.includes('ALREADY_USED'))) {
        replayBlocked = true;
      }
    }

    if (replayBlocked) {
      console.log(`   ${COLORS.green}✅ TEST 9 PASSED: Replay strictly blocked with 403 (TICKET ALREADY SCANNED).${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 9 FAILED: Used ticket was rescanned without rejection!`);
    }

    // -------------------------------------------------------------
    // TEST 10: 24-Hour QR Availability Gate Preservation
    // -------------------------------------------------------------
    console.log(`\n🔟 [24-Hour Gate] Verifying 24-hour unlock security gate for future events...`);
    const farFutureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days in future
    const futureEvRes = await client.query(
      `INSERT INTO events (title, start_date, end_date, venue, city_id, category_id, organizer_id, status, total_seats, available_seats)
       VALUES ('FAR FUTURE TEST EVENT', $1, $2, 'Arena', (SELECT id FROM cities LIMIT 1), (SELECT id FROM categories LIMIT 1), (SELECT id FROM users WHERE role = 'ORGANIZER' LIMIT 1), 'PUBLISHED', 10, 10)
       RETURNING id`,
      [farFutureStart, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 3600000).toISOString()]
    );
    const farFutureEvId = futureEvRes.rows[0].id;

    // Create unlocked ticket
    const futureTicketRes = await client.query(
      `INSERT INTO tickets (booking_id, user_id, event_id, seat_id, ticket_number, status, is_locked)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE', false) RETURNING id`,
      [bookingId, userId, farFutureEvId, fixture.seats[6].id, `TICK-GATE-${Date.now()}`]
    );
    const futureTicketId = futureTicketRes.rows[0].id;

    let gateEnforced = false;
    try {
      await getTicketQRCode(futureTicketId, userId);
    } catch (err) {
      if (err.statusCode === 403 && err.message.includes('24 hours before the event')) {
        gateEnforced = true;
      }
    }

    // Cleanup gate test records
    await client.query(`DELETE FROM tickets WHERE id = $1`, [futureTicketId]);
    await client.query(`DELETE FROM events WHERE id = $1`, [farFutureEvId]);

    if (gateEnforced) {
      console.log(`   ${COLORS.green}✅ TEST 10 PASSED: 24-hour unlock gate preserved (HTTP 403).${COLORS.reset}`);
      passedCount++;
    } else {
      throw new Error(`TEST 10 FAILED: 24-hour gate was bypassed!`);
    }

    // -------------------------------------------------------------
    // SUMMARY
    // -------------------------------------------------------------
    console.log(`\n${COLORS.bold}${COLORS.cyan}══════════════════════════════════════════════════════════════════════${COLORS.reset}`);
    console.log(`${COLORS.bold}${COLORS.green}  OFFLINE QR & TOTP SUITE SUMMARY: ${passedCount}/${totalTests} TESTS PASSED (100%)${COLORS.reset}`);
    console.log(`${COLORS.cyan}══════════════════════════════════════════════════════════════════════${COLORS.reset}\n`);

  } catch (err) {
    console.error(`\n${COLORS.red}❌ QR Verification failed:${COLORS.reset}`, err?.message || err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    if (redis.status === 'ready') await redis.quit();
  }
}

runOfflineQRVerification().then(() => {
  // Use process.exitCode (set to 1 on failure); BullMQ/Redis handles keep the loop alive.
  setTimeout(() => process.exit(), 100);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});

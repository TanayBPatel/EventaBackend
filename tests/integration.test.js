/**
 * Integration tests against a real PostgreSQL + Redis.
 *
 * Covers the four research pillars end to end through the real service
 * modules (no HTTP layer):
 *   1. Adaptive locking: exactly one winner per seat under concurrent load,
 *      and the lock strategy follows measured contention.
 *   2. Bot detection: paced human traffic allowed, burst traffic blocked
 *      in-path by reserveSeats.
 *   3. TOTP tickets: online/offline validation, skew window, tampering,
 *      lock gate and anti-replay.
 *   4. Search: PostgreSQL fallback and intent (session) re-ranking.
 * plus lifecycle guards (past events, expired tickets).
 *
 * Requirements: DATABASE_URL and REDIS_URL pointing at a database prepared with
 *   node scripts/ci/apply-schema.js && node src/database/migrate.js
 * Redis must be reachable on 127.0.0.1:6379 because src/queue/redisSetup.js
 * hard-codes that address. MeiliSearch is optional. Polar is never contacted:
 * checkout creation is replaced with a test double.
 *
 * Every user this suite creates is unique to the run, so it is safe to re-run
 * against the same database.
 *
 *   node --test --test-force-exit tests/integration.test.js
 */
import { describe, test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

import { pool } from '../src/config/database.js';
import redis, { removeSeatLock } from '../src/config/redis.js';
import { polar } from '../src/config/polar.js';
import { meiliClient } from '../src/config/meilisearch.js';
import { reserveSeats, confirmBooking } from '../src/modules/bookings/service.js';
import { completeMarketplacePurchase } from '../src/modules/marketplace/service.js';
import { scheduleEventReminder } from '../src/queue/controller.js';
import { resetActiveConnections, recordEventDemand } from '../src/modules/bookings/adaptiveController.js';
import { evaluateBookingRisk } from '../src/utils/botDetectionEngine.js';
import { validateQRCode, markTicketAsUsed } from '../src/modules/scan/service.js';
import { getTicketQRCode } from '../src/modules/tickets/service.js';
import { searchEvents } from '../src/modules/search/service.js';
import {
  TOTP_STEP_SECONDS,
  generateSharedSecretSeed,
  generateTOTP,
} from '../src/utils/totpGenerator.js';
import { notificationQueue, emailQueue } from '../src/queue/allQueues.js';
import { redis as queueRedis } from '../src/queue/redisSetup.js';
import { seedResearchTestData, RESEARCH_EVENT_PREFIX } from './seed_research_test_data.js';
import { resetResearchTestData } from './reset_research_test_data.js';

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const MOCK_CHECKOUT_URL = 'https://sandbox.polar.test/checkout/integration-test';

const ctx = {
  eventId: null,
  seats: [],
  users: {},
  createdUserIds: [],
};

// ── helpers ────────────────────────────────────────────────────────────────

async function createUser(label, role = 'USER') {
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, role) VALUES ($1, $2, $3) RETURNING id, email`,
    [`it-${RUN}-${label}@eventa.test`, `IT ${label} ${RUN}`, role]
  );
  ctx.createdUserIds.push(rows[0].id);
  return rows[0];
}

async function createEvent({ title, startOffsetMs, durationMs = 4 * 3600 * 1000 }) {
  const { rows: refs } = await pool.query(
    `SELECT (SELECT id FROM cities WHERE is_active = true ORDER BY name LIMIT 1) AS city_id,
            (SELECT id FROM categories ORDER BY name LIMIT 1) AS category_id`
  );
  const start = new Date(Date.now() + startOffsetMs);
  const end = new Date(start.getTime() + durationMs);
  const { rows } = await pool.query(
    `INSERT INTO events (title, description, category_id, city_id, organizer_id,
                         start_date, end_date, status, venue, total_seats, available_seats)
     VALUES ($1, 'integration test event', $2, $3, $4, $5, $6, 'PUBLISHED', 'CI Arena', 2, 2)
     RETURNING id`,
    [title, refs[0].category_id, refs[0].city_id, ctx.users.organizer.id, start, end]
  );
  const eventId = rows[0].id;
  const { rows: cat } = await pool.query(
    `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
     VALUES ($1, 'General', 25.00, 2, 2) RETURNING id`,
    [eventId]
  );
  const { rows: seats } = await pool.query(
    `INSERT INTO seats (event_id, seat_category_id, seat_number, section, status)
     VALUES ($1, $2, 'CI-1', 'CI', 'AVAILABLE'), ($1, $2, 'CI-2', 'CI', 'AVAILABLE')
     RETURNING id`,
    [eventId, cat[0].id]
  );
  return { eventId, seats };
}

async function createTicket({ eventId, seatId, userId, isLocked, seed = null, qrPayload = null }) {
  const { rows: booking } = await pool.query(
    `INSERT INTO bookings (user_id, event_id, total_amount, status)
     VALUES ($1, $2, 50.00, 'CONFIRMED') RETURNING id`,
    [userId, eventId]
  );
  const { rows } = await pool.query(
    `INSERT INTO tickets (booking_id, user_id, event_id, seat_id, ticket_number,
                          status, is_locked, qr_payload, qr_code, shared_secret_seed)
     VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6, $7, 'data:image/png;base64,placeholder', $8)
     RETURNING id`,
    [
      booking[0].id,
      userId,
      eventId,
      seatId,
      `IT-${RUN}-${Math.random().toString(36).slice(2, 10)}`,
      isLocked,
      qrPayload,
      seed,
    ]
  );
  return rows[0].id;
}

/** Reset the per-event sliding demand window so each scenario starts cold. */
async function clearContention(eventId = ctx.eventId) {
  await redis.del(`contention:event:${eventId}`);
  await resetActiveConnections();
}

/** Fire reservations for one seat concurrently and split winners/losers. */
async function race(users, seatId, tag) {
  await removeSeatLock(seatId);
  const settled = await Promise.allSettled(
    users.map((u, i) =>
      reserveSeats(u.id, ctx.eventId, [seatId], {
        ipHash: `it-${RUN}-${tag}-ip-${i}`,
        userAgentHash: `it-${RUN}-${tag}-ua-${i}`,
      })
    )
  );
  return {
    winners: settled.filter((r) => r.status === 'fulfilled').map((r) => r.value),
    losers: settled.filter((r) => r.status === 'rejected').map((r) => r.reason),
  };
}

async function assertSingleWinner({ winners, losers }, seatId, contenders) {
  assert.equal(
    winners.length,
    1,
    `expected exactly 1 winner, got ${winners.length}; loser errors: ${losers.map((e) => e.message).join(' | ')}`
  );
  assert.equal(losers.length, contenders - 1);
  for (const err of losers) {
    assert.equal(err.statusCode, 409, `loser should get 409, got ${err.statusCode}: ${err.message}`);
  }

  const { rows } = await pool.query(`SELECT status, locked_by FROM seats WHERE id = $1`, [seatId]);
  assert.equal(rows[0].status, 'SOFT_LOCKED');
  assert.equal(rows[0].locked_by, winners[0].user_id);

  const { rows: links } = await pool.query(
    `SELECT count(*)::int AS n
     FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
     WHERE bs.seat_id = $1 AND b.status = 'PENDING'`,
    [seatId]
  );
  assert.equal(links[0].n, 1, 'seat must be attached to exactly one pending booking (no double booking)');
}

/** Wait until at least `marginMs` remain in the current TOTP window. */
async function awayFromTotpBoundary(marginMs = 3000) {
  const stepMs = TOTP_STEP_SECONDS * 1000;
  const remaining = stepMs - (Date.now() % stepMs);
  if (remaining < marginMs) await sleep(remaining + 50);
}

// ── lifecycle ──────────────────────────────────────────────────────────────

before(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set for integration tests (see docker-compose.yml)');
  }
  await pool.query('SELECT 1');
  assert.equal(await redis.ping(), 'PONG', 'Redis (REDIS_URL) must be reachable');
  assert.equal(await queueRedis.ping(), 'PONG', 'Redis must be reachable on 127.0.0.1:6379 for BullMQ');

  // Polar is an external payment API; never call it from tests.
  mock.method(polar.checkouts, 'create', async () => ({ url: MOCK_CHECKOUT_URL }));

  await resetResearchTestData();
  const fixture = await seedResearchTestData();
  ctx.eventId = fixture.eventId;
  ctx.seats = fixture.seats;
  assert.ok(ctx.seats.length >= 20, `fixture should have 50 seats, has ${ctx.seats.length}`);

  ctx.users.organizer = await createUser('organizer', 'ORGANIZER');
  ctx.users.racers = [];
  for (let i = 0; i < 5; i++) ctx.users.racers.push(await createUser(`racer${i}`));
  ctx.users.human = await createUser('human');
  ctx.users.bot = await createUser('bot');
  ctx.users.attendee = await createUser('attendee');
  ctx.users.searcher = await createUser('searcher');
});

after(async () => {
  mock.restoreAll();
  try {
    if (ctx.createdUserIds.length > 0) {
      // Keep the shared telemetry table clean so later runs/scripts that
      // pick arbitrary users are not affected by this suite's bot traffic.
      await pool.query(`DELETE FROM user_activity_telemetry WHERE user_id = ANY($1::uuid[])`, [
        ctx.createdUserIds,
      ]);
    }
    if (ctx.eventId) await clearContention();
  } finally {
    await Promise.allSettled([notificationQueue.close(), emailQueue.close()]);
    await Promise.allSettled([redis.quit(), queueRedis.quit()]);
    await pool.end();
  }
});

// ── Pillar 1: adaptive locking ─────────────────────────────────────────────

describe('Pillar 1: adaptive locking under real contention', () => {
  test('exactly one of five concurrent reservations for the same seat wins', async () => {
    await clearContention();
    const seat = ctx.seats[0];
    const result = await race(ctx.users.racers, seat.id, 'race');
    await assertSingleWinner(result, seat.id, ctx.users.racers.length);
    assert.equal(result.winners[0].paymentUrl, MOCK_CHECKOUT_URL);
  });

  test('low contention: a lone reservation uses the optimistic (NONE) strategy', async () => {
    await clearContention();
    const seat = ctx.seats[1];
    const { winners, losers } = await race([ctx.users.racers[0]], seat.id, 'low');
    assert.equal(losers.length, 0, losers.map((e) => e.message).join(' | '));
    assert.equal(winners[0].contentionLevel, 'LOW');
    assert.equal(winners[0].lockStrategy, 'NONE');
  });

  test('medium contention: four contenders, single winner', async () => {
    await clearContention();
    const seat = ctx.seats[2];
    const contenders = ctx.users.racers.slice(0, 4);
    const result = await race(contenders, seat.id, 'medium');
    await assertSingleWinner(result, seat.id, contenders.length);
  });

  test('high contention: demand burst escalates to HARD locking with a single winner', async () => {
    await clearContention();
    for (let i = 0; i < 12; i++) await recordEventDemand(ctx.eventId);
    const seat = ctx.seats[3];
    const result = await race(ctx.users.racers, seat.id, 'high');
    await assertSingleWinner(result, seat.id, ctx.users.racers.length);
    assert.equal(result.winners[0].contentionLevel, 'HIGH');
    assert.equal(result.winners[0].lockStrategy, 'HARD');
  });
});

// ── Pillar 2: bot detection ────────────────────────────────────────────────

describe('Pillar 2: behavioural bot detection', () => {
  const humanIp = `it-${RUN}-human-ip`;
  const botIp = `it-${RUN}-bot-ip`;

  test('paced human browsing is allowed (no false positive)', async () => {
    const now = Date.now();
    await pool.query(
      `INSERT INTO user_activity_telemetry (user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash)
       VALUES ($1, $2, 'VIEW', $3, $6, 'chrome_win'),
              ($1, $2, 'CLICK', $4, $6, 'chrome_win'),
              ($1, $2, 'HOVER', $5, $6, 'chrome_win')`,
      [ctx.users.human.id, ctx.eventId, now - 60000, now - 30000, now - 5000, humanIp]
    );

    const risk = await evaluateBookingRisk({
      userId: ctx.users.human.id,
      eventId: ctx.eventId,
      ipHash: humanIp,
      userAgentHash: 'chrome_win',
    });
    assert.equal(risk.allowed, true, `human blocked: ${JSON.stringify(risk.reasons)}`);
    assert.ok(risk.riskScore < 0.3, `human risk score too high: ${risk.riskScore}`);
  });

  test('sub-20ms click bursts are flagged with explainable reasons', async () => {
    const now = Date.now();
    const values = [];
    const params = [];
    for (let i = 0; i < 20; i++) {
      const p = params.length;
      values.push(`($${p + 1}, $${p + 2}, 'CLICK', $${p + 3}, $${p + 4}, 'bot_agent_python')`);
      params.push(ctx.users.bot.id, ctx.eventId, now - 1000 + i * 15, botIp);
    }
    await pool.query(
      `INSERT INTO user_activity_telemetry (user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash)
       VALUES ${values.join(', ')}`,
      params
    );

    const risk = await evaluateBookingRisk({
      userId: ctx.users.bot.id,
      eventId: ctx.eventId,
      ipHash: botIp,
      userAgentHash: 'bot_agent_python',
    });
    assert.equal(risk.allowed, false, `bot allowed: ${JSON.stringify(risk)}`);
    assert.ok(risk.riskScore >= 0.8, `bot risk score too low: ${risk.riskScore}`);
    assert.ok(Array.isArray(risk.reasons) && risk.reasons.length > 0, 'expected explainable reasons');
  });

  test('reserveSeats blocks the flagged account in-path with 403 and leaves the seat free', async () => {
    const seat = ctx.seats[4];
    await removeSeatLock(seat.id);
    await assert.rejects(
      reserveSeats(ctx.users.bot.id, ctx.eventId, [seat.id], {
        ipHash: botIp,
        userAgentHash: 'bot_agent_python',
      }),
      (err) => {
        assert.equal(err.statusCode, 403);
        assert.match(err.message, /Automated activity detected/);
        return true;
      }
    );
    const { rows } = await pool.query(`SELECT status FROM seats WHERE id = $1`, [seat.id]);
    assert.equal(rows[0].status, 'AVAILABLE');
  });
});

// ── Pillar 3: TOTP tickets ─────────────────────────────────────────────────

describe('Pillar 3: time-sliced QR validation and ticket lifecycle', () => {
  const seed = generateSharedSecretSeed();
  const onlineToken = `IT_ONLINE_${RUN}`;
  let ticketId;
  let unlockedTicketId;
  let admittedPayload;

  before(async () => {
    ticketId = await createTicket({
      eventId: ctx.eventId,
      seatId: ctx.seats[10].id,
      userId: ctx.users.attendee.id,
      isLocked: true,
      seed,
      qrPayload: onlineToken,
    });
    unlockedTicketId = await createTicket({
      eventId: ctx.eventId,
      seatId: ctx.seats[11].id,
      userId: ctx.users.attendee.id,
      isLocked: false,
      seed,
      qrPayload: `IT_UNLOCKED_${RUN}`,
    });
  });

  test('online mode accepts the server-issued token', async () => {
    const res = await validateQRCode(onlineToken, ctx.eventId, ctx.users.organizer.id);
    assert.equal(res.valid, true, JSON.stringify(res));
    assert.equal(res.mode, 'ONLINE');
    assert.equal(res.ticket.id, ticketId);
  });

  test('offline mode accepts the current TOTP window', async () => {
    await awayFromTotpBoundary();
    const { totp } = generateTOTP(seed, Date.now());
    const res = await validateQRCode(`${ticketId}:${totp}`, ctx.eventId, ctx.users.organizer.id);
    assert.equal(res.valid, true, JSON.stringify(res));
    assert.equal(res.mode, 'OFFLINE');
    assert.equal(res.windowOffset, 0);
  });

  test('offline mode tolerates one window of scanner clock skew', async () => {
    await awayFromTotpBoundary();
    const { totp } = generateTOTP(seed, Date.now() - TOTP_STEP_SECONDS * 1000);
    const res = await validateQRCode(`${ticketId}:${totp}`, ctx.eventId, ctx.users.organizer.id);
    assert.equal(res.valid, true, JSON.stringify(res));
    assert.equal(res.windowOffset, -1);
  });

  test('a stale TOTP (3 windows old) is rejected', async () => {
    await awayFromTotpBoundary();
    const { totp } = generateTOTP(seed, Date.now() - 3 * TOTP_STEP_SECONDS * 1000);
    const res = await validateQRCode(`${ticketId}:${totp}`, ctx.eventId, ctx.users.organizer.id);
    assert.equal(res.valid, false);
    assert.equal(res.reason, 'INVALID_TOTP');
  });

  test('tampered digits and codes from a different seed are rejected', async () => {
    await awayFromTotpBoundary();
    const now = Date.now();
    const acceptable = new Set(
      [-1, 0, 1].map((w) => generateTOTP(seed, now + w * TOTP_STEP_SECONDS * 1000).totp)
    );
    let tampered = 0;
    while (acceptable.has(String(tampered).padStart(6, '0'))) tampered++;
    const tamperedRes = await validateQRCode(
      `${ticketId}:${String(tampered).padStart(6, '0')}`,
      ctx.eventId,
      ctx.users.organizer.id
    );
    assert.equal(tamperedRes.valid, false);
    assert.equal(tamperedRes.reason, 'INVALID_TOTP');

    let alien;
    do {
      alien = generateTOTP(generateSharedSecretSeed(), now).totp;
    } while (acceptable.has(alien));
    const alienRes = await validateQRCode(`${ticketId}:${alien}`, ctx.eventId, ctx.users.organizer.id);
    assert.equal(alienRes.valid, false);
    assert.equal(alienRes.reason, 'INVALID_TOTP');
  });

  test('a ticket that has not been locked is rejected at the gate', async () => {
    await awayFromTotpBoundary();
    const { totp } = generateTOTP(seed, Date.now());
    const res = await validateQRCode(`${unlockedTicketId}:${totp}`, ctx.eventId, ctx.users.organizer.id);
    assert.equal(res.valid, false);
    assert.equal(res.reason, 'NOT_LOCKED');
  });

  test('QR is withheld until 24 hours before the event', async () => {
    await assert.rejects(getTicketQRCode(unlockedTicketId, ctx.users.attendee.id), (err) => {
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /24 hours before the event/);
      return true;
    });
  });

  test('admission marks the ticket USED, audits it, and blocks a replay', async () => {
    await awayFromTotpBoundary();
    admittedPayload = `${ticketId}:${generateTOTP(seed, Date.now()).totp}`;
    const scanned = await markTicketAsUsed(admittedPayload, ctx.eventId, ctx.users.organizer.id);
    assert.equal(scanned.id, ticketId);

    const { rows } = await pool.query(`SELECT status, used_at, scanned_by FROM tickets WHERE id = $1`, [ticketId]);
    assert.equal(rows[0].status, 'USED');
    assert.ok(rows[0].used_at);
    assert.equal(rows[0].scanned_by, ctx.users.organizer.id);

    const { rows: audit } = await pool.query(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'TICKET_ENTRY' AND resource_id = $1`,
      [ticketId]
    );
    assert.equal(audit[0].n, 1);

    for (const payload of [admittedPayload, onlineToken]) {
      await assert.rejects(validateQRCode(payload, ctx.eventId, ctx.users.organizer.id), (err) => {
        assert.equal(err.statusCode, 403);
        assert.match(err.message, /ALREADY SCANNED/);
        return true;
      });
    }
    await assert.rejects(markTicketAsUsed(admittedPayload, ctx.eventId, ctx.users.organizer.id), (err) => {
      assert.equal(err.statusCode, 400);
      return true;
    });
  });
});

// ── Pillar 4: search ───────────────────────────────────────────────────────

describe('Pillar 4: search with PostgreSQL fallback and intent re-ranking', () => {
  test('finds the research event with card fields populated', async () => {
    const res = await searchEvents({ query: RESEARCH_EVENT_PREFIX, limit: 10 }, { userId: ctx.users.searcher.id });
    assert.ok(['MEILISEARCH', 'POSTGRES_FALLBACK'].includes(res.engine), `unexpected engine ${res.engine}`);
    const hit = res.events.find((e) => String(e.id) === String(ctx.eventId));
    assert.ok(hit, `research event not found via ${res.engine}; got ${res.events.length} events`);
    assert.ok(hit.start_date, 'start_date must be populated');
    assert.ok(hit.city_name, 'city_name must be populated');
    assert.ok(hit.category_name, 'category_name must be populated');
  });

  test('falls back to PostgreSQL when MeiliSearch is unreachable', async (t) => {
    const healthy = await meiliClient.isHealthy().catch(() => false);
    if (healthy) {
      t.skip('MeiliSearch is running; fallback path not exercised');
      return;
    }
    const res = await searchEvents({ query: 'CONTENTION', limit: 10 }, {});
    assert.equal(res.engine, 'POSTGRES_FALLBACK');
    assert.ok(res.events.some((e) => String(e.id) === String(ctx.eventId)));
  });

  test('recent BOOK telemetry gives the event a positive session boost', async () => {
    await pool.query(
      `INSERT INTO user_activity_telemetry (user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash)
       VALUES ($1, $2, 'BOOK', $3, $4, 'it_ua')`,
      [ctx.users.searcher.id, ctx.eventId, Date.now(), `it-${RUN}-searcher-ip`]
    );
    const res = await searchEvents({ query: RESEARCH_EVENT_PREFIX, limit: 10 }, { userId: ctx.users.searcher.id });
    const hit = res.events.find((e) => String(e.id) === String(ctx.eventId));
    assert.ok(hit, 'research event missing from re-ranked results');
    assert.ok(hit.session_boost > 0, `expected session_boost > 0, got ${hit.session_boost}`);
    assert.ok(Number.isFinite(hit.final_score), 'final_score must be computed');
  });
});

// ── Lifecycle guards ───────────────────────────────────────────────────────

describe('Lifecycle guards', () => {
  let past;

  before(async () => {
    past = await createEvent({ title: `CI PAST EVENT ${RUN}`, startOffsetMs: -48 * 3600 * 1000 });
  });

  test('booking a past event is rejected with 400', async () => {
    await assert.rejects(
      reserveSeats(ctx.users.racers[1].id, past.eventId, [past.seats[0].id], {
        ipHash: `it-${RUN}-past-ip`,
        userAgentHash: 'it_ua',
      }),
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /past event/i);
        return true;
      }
    );
  });

  test('a ticket for an event that has ended is rejected at the scanner', async () => {
    const token = `IT_EXPIRED_${RUN}`;
    await createTicket({
      eventId: past.eventId,
      seatId: past.seats[1].id,
      userId: ctx.users.attendee.id,
      isLocked: true,
      seed: generateSharedSecretSeed(),
      qrPayload: token,
    });
    await assert.rejects(validateQRCode(token, past.eventId, ctx.users.organizer.id), (err) => {
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /EXPIRED/);
      return true;
    });
  });
});

// ── Notifications and resale records (bugs found by the lint pass) ─────────

describe('Booking reminders and marketplace payment records', () => {
  let future;

  before(async () => {
    future = await createEvent({ title: `CI FUTURE EVENT ${RUN}`, startOffsetMs: 72 * 3600 * 1000 });
  });

  test('confirming a booking schedules one reminder 24h before the event', async () => {
    const buyer = await createUser('reminder-buyer');
    const booking = await reserveSeats(buyer.id, future.eventId, [future.seats[0].id], {
      ipHash: `it-${RUN}-reminder-ip`,
      userAgentHash: `it-${RUN}-reminder-ua`,
    });

    await confirmBooking(buyer.id, booking.id, `it_pay_${RUN}`, { allowExpired: true });

    const job = await notificationQueue.getJob(`event-reminder-${booking.id}`);
    assert.ok(job, 'reminder job must exist for the confirmed booking');
    assert.equal(job.data.userId, buyer.id);
    assert.equal(job.data.metadata.eventId, future.eventId);

    // Event starts in 72h, so the reminder is due in ~48h (not 1 minute).
    const expected = 48 * 3600 * 1000;
    assert.ok(
      Math.abs(job.opts.delay - expected) < 5 * 60 * 1000,
      `delay ${job.opts.delay}ms should be ~48h`
    );

    const emailJob = await emailQueue.getJob(`event-reminder-email-${booking.id}`);
    assert.ok(emailJob, 'reminder email job must exist');
    assert.ok(emailJob.data.eventTime, 'reminder email must carry the event start time');

    // Scheduling again for the same booking must not create a duplicate.
    await scheduleEventReminder({
      userId: buyer.id,
      bookingId: booking.id,
      eventId: future.eventId,
      title: 'dup',
      startTime: new Date(Date.now() + 72 * 3600 * 1000),
      email: buyer.email,
    });
    const delayed = await notificationQueue.getDelayed();
    const forBooking = delayed.filter((j) => j.id === `event-reminder-${booking.id}`);
    assert.equal(forBooking.length, 1, 'exactly one reminder per booking');

    await Promise.allSettled([job.remove(), emailJob.remove()]);
  });

  test('a completed resale records the buyer, payment id and sale time', async () => {
    const seller = await createUser('resale-seller');
    const buyer = await createUser('resale-buyer');
    const ticketId = await createTicket({
      eventId: future.eventId,
      seatId: future.seats[1].id,
      userId: seller.id,
      isLocked: false,
    });
    const { rows: listing } = await pool.query(
      `INSERT INTO marketplace_listings (ticket_id, seller_id, price, status)
       VALUES ($1, $2, 40.00, 'ACTIVE') RETURNING id`,
      [ticketId, seller.id]
    );
    const paymentId = `polar_order_it_${RUN}`;

    const result = await completeMarketplacePurchase(listing[0].id, buyer.id, paymentId);
    assert.ok(result?.newTicketId, 'buyer must receive a re-issued ticket');

    const { rows } = await pool.query(
      `SELECT status, buyer_id, payment_id, sold_at FROM marketplace_listings WHERE id = $1`,
      [listing[0].id]
    );
    assert.equal(rows[0].status, 'SOLD');
    assert.equal(rows[0].buyer_id, buyer.id);
    assert.equal(rows[0].payment_id, paymentId);
    assert.ok(rows[0].sold_at instanceof Date, 'sold_at must be set');

    // A redelivered webhook for the same listing is a no-op and keeps the record.
    const again = await completeMarketplacePurchase(listing[0].id, buyer.id, 'polar_order_duplicate');
    assert.equal(again?.idempotency, true);
    const { rows: after } = await pool.query(
      `SELECT payment_id FROM marketplace_listings WHERE id = $1`,
      [listing[0].id]
    );
    assert.equal(after[0].payment_id, paymentId);
  });
});

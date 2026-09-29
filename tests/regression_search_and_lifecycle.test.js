import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../src/config/database.js';
import { redis } from '../src/config/redis.js';
import * as searchService from '../src/modules/search/service.js';
import * as scanService from '../src/modules/scan/service.js';
import * as ticketService from '../src/modules/tickets/service.js';
import * as bookingService from '../src/modules/bookings/service.js';
import { rerankEvents, buildSessionBoostMap } from '../src/utils/rankingEngine.js';
import { generateSharedSecretSeed, generateTOTP } from '../src/utils/totpGenerator.js';

describe('REGRESSION AUDIT: Search Query, Filters & Two-Stage Intent Reranking', () => {

  test('Stage 1 & 2: Search returns text-relevant hits for query without corruption', async () => {
    // Search for "Shakespeare"
    const results = await searchService.searchEvents({
      query: 'Shakespeare',
      limit: 10,
    });

    assert.ok(results.events.length > 0, 'Expected to find Shakespeare event');
    const firstHit = results.events[0];
    assert.match(firstHit.title.toLowerCase(), /shakespeare/, 'Top result must contain "shakespeare"');
    assert.ok(firstHit.start_date, 'start_date must be populated for frontend cards');
    assert.ok(firstHit.city_name, 'city_name must be populated');
    assert.ok(firstHit.category_name, 'category_name must be populated');
  });

  test('Combined query and sidebar filter: query + city satisfies both', async () => {
    // Find an event title and its city
    const sample = await pool.query(
      `SELECT e.title, ci.name as city_name 
       FROM events e 
       JOIN cities ci ON e.city_id = ci.id 
       WHERE e.status = 'PUBLISHED' 
       LIMIT 1`
    );
    const { title, city_name } = sample.rows[0];
    const firstWord = title.split(' ')[0];

    const results = await searchService.searchEvents({
      query: firstWord,
      city: city_name,
      limit: 10,
    });

    assert.ok(results.events.length > 0, `Expected hits for query="${firstWord}" and city="${city_name}"`);
    for (const ev of results.events) {
      assert.equal(ev.city_name.toLowerCase(), city_name.toLowerCase(), 'Every hit must match the filtered city');
    }
  });

  test('Intent safety: Session boost CANNOT make an irrelevant event outrank a strong text match', () => {
    const candidateHits = [
      {
        id: 'candidate-strong-match',
        title: 'Rock Concert World Tour',
        _rankingScore: 0.95, // High keyword relevance
      },
      {
        id: 'candidate-weak-match',
        title: 'Football Workshop and Training',
        _rankingScore: 0.30, // Weak keyword relevance
      },
    ];

    // Simulate high session boost for the football workshop
    const sessionBoostMap = new Map();
    sessionBoostMap.set('candidate-weak-match', 10.0); // Extremely high session interaction boost
    sessionBoostMap.set('candidate-strong-match', 0.0);  // No session interactions

    const reranked = rerankEvents(candidateHits, sessionBoostMap, 0.25);

    // Strong text match MUST remain #1 despite the weak candidate having massive session boost
    assert.equal(
      reranked[0].id,
      'candidate-strong-match',
      'Strong text relevance candidate must NOT be overturned by irrelevant high-boost candidate'
    );
    assert.ok(
      reranked[0].final_score > reranked[1].final_score,
      `Expected ${reranked[0].final_score} > ${reranked[1].final_score}`
    );
  });

  test('Intent promotion: Bounded session boost successfully breaks ties between similarly relevant candidates', () => {
    const candidateHits = [
      { id: 'event-a', title: 'Music Night Alpha', _rankingScore: 0.85 },
      { id: 'event-b', title: 'Music Night Beta', _rankingScore: 0.83 },
    ];

    const sessionBoostMap = new Map();
    sessionBoostMap.set('event-b', 1.5); // User actively clicked on event-b

    const reranked = rerankEvents(candidateHits, sessionBoostMap, 0.25);

    // Event B should be promoted above Event A because their baseline relevance is close
    assert.equal(reranked[0].id, 'event-b', 'User interest should promote Event B over similar competitor');
  });

  test('Empty query returns default results without error', async () => {
    const results = await searchService.searchEvents({
      query: '',
      limit: 5,
    });
    assert.ok(Array.isArray(results.events));
    assert.ok(results.events.length > 0);
  });
});

describe('REGRESSION AUDIT: Event & Ticket Lifecycle Integrity', () => {

  test('Past event booking is strictly rejected with HTTP 400', async () => {
    // Find a past event
    const pastEventRes = await pool.query(
      `SELECT id, title, start_date FROM events WHERE start_date < NOW() LIMIT 1`
    );
    assert.ok(pastEventRes.rows.length > 0, 'Expected a historical past event fixture');
    const pastEvent = pastEventRes.rows[0];

    // Find an available seat
    const seatRes = await pool.query(
      `SELECT id FROM seats WHERE event_id = $1 LIMIT 1`,
      [pastEvent.id]
    );

    if (seatRes.rows.length > 0) {
      await assert.rejects(
        async () => {
          await bookingService.reserveSeats({
            userId: '00000000-0000-0000-0000-000000000001',
            eventId: pastEvent.id,
            seatIds: [seatRes.rows[0].id],
          });
        },
        (err) => {
          assert.equal(err.statusCode, 400);
          assert.match(err.message, /past event/i);
          return true;
        }
      );
    }
  });

  test('Future event booking succeeds for available seat under normal user flow', async () => {
    // Find a future event with available seats
    const futureEventRes = await pool.query(
      `SELECT e.id, e.title 
       FROM events e 
       JOIN seats s ON s.event_id = e.id 
       WHERE e.start_date > NOW() + INTERVAL '48 hours'
         AND s.status = 'AVAILABLE'
       LIMIT 1`
    );
    assert.ok(futureEventRes.rows.length > 0, 'Expected a future event fixture');
    const futureEvent = futureEventRes.rows[0];

    const seatRes = await pool.query(
      `SELECT id FROM seats WHERE event_id = $1 AND status = 'AVAILABLE' LIMIT 1`,
      [futureEvent.id]
    );
    const seatId = seatRes.rows[0].id;

    // Normal reservation attempt
    const reservation = await bookingService.reserveSeats({
      userId: '55d9216e-60db-4a00-8c97-20678a1c39ba',
      eventId: futureEvent.id,
      seatIds: [seatId],
    });

    assert.ok(reservation.id, 'Expected successful booking reservation');

    // Clean up reservation to restore seat to AVAILABLE
    await pool.query(`DELETE FROM bookings WHERE id = $1`, [reservation.id]);
    await pool.query(`UPDATE seats SET status = 'AVAILABLE', locked_by = NULL, locked_at = NULL WHERE id = $1`, [seatId]);
    await redis.del(`seat_lock:${seatId}`);
  });

  test('Expired historical tickets are rejected from admission scan', async () => {
    // Find a ticket belonging to an event that has ended
    const expiredTicketRes = await pool.query(
      `SELECT t.id, t.event_id, t.qr_payload, t.shared_secret_seed, e.title, e.start_date, e.end_date
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       WHERE e.end_date < NOW()
       LIMIT 1`
    );

    assert.ok(expiredTicketRes.rows.length > 0, 'Expected an expired ticket fixture');
    const expTicket = expiredTicketRes.rows[0];

    // Attempt online scan
    await assert.rejects(
      async () => {
        await scanService.validateQRCode(expTicket.qr_payload || `${expTicket.id}:123456`, expTicket.event_id, 'scanner-id');
      },
      (err) => {
        assert.ok(err.statusCode === 403 || err.statusCode === 400);
        assert.match(err.message, /EXPIRED|ALREADY SCANNED/i);
        return true;
      }
    );
  });

  test('Already USED ticket cannot be scanned again (Anti-Double Entry)', async () => {
    // Find a USED ticket
    const usedTicketRes = await pool.query(
      `SELECT t.id, t.event_id, t.qr_payload, t.shared_secret_seed
       FROM tickets t
       WHERE t.status = 'USED'
       LIMIT 1`
    );

    if (usedTicketRes.rows.length > 0) {
      const usedTicket = usedTicketRes.rows[0];
      await assert.rejects(
        async () => {
          await scanService.validateQRCode(usedTicket.qr_payload || `${usedTicket.id}:123456`, usedTicket.event_id, 'scanner-id');
        },
        (err) => {
          assert.equal(err.statusCode, 403);
          assert.match(err.message, /ALREADY SCANNED/i);
          return true;
        }
      );
    }
  });

  test('Future ticket cannot generate QR if event is more than 24 hours away', async () => {
    // Find a future ticket for an event > 24 hours away
    const farFutureTicket = await pool.query(
      `SELECT t.id, t.user_id, t.is_locked, e.start_date
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       WHERE e.start_date > NOW() + INTERVAL '48 hours'
         AND t.is_locked = false
       LIMIT 1`
    );

    if (farFutureTicket.rows.length > 0) {
      const t = farFutureTicket.rows[0];
      await assert.rejects(
        async () => {
          await ticketService.getTicketQRCode(t.id, t.user_id);
        },
        (err) => {
          assert.equal(err.statusCode, 403);
          assert.match(err.message, /24 hours before the event/i);
          return true;
        }
      );
    }
  });

  after(async () => {
    try {
      await pool.end();
      await redis.quit();
    } catch (_) {}
    setTimeout(() => process.exit(0), 100);
  });
});

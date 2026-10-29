/**
 * Live ingestion of scarce actions into the PCCD engine.
 *
 * Seat views from the seat picker and seat holds from the reservation service are
 * converted into engine actions as they happen. After each action the engine refreshes
 * the evidence of the accounts it touched and writes their entries E:{event}:{account}
 * to Redis, which is what the gate in reserveSeats reads.
 *
 * Every live action is also appended to p2_actions (data_origin = 'live') so that a sale
 * can be replayed and audited later. Ingestion never throws into the request path.
 */

import { pool } from '../../config/database.js';
import { pccdEngine } from './PccdEngine.js';

const META_TTL_MS = 10 * 60 * 1000;
const metaCache = new Map();        // eventId -> { at, seats: Map(seatId -> {section}), nSeats, nSections }
let populationCache = null;         // { at, n }

async function eventMeta(eventId) {
  const hit = metaCache.get(eventId);
  if (hit && Date.now() - hit.at < META_TTL_MS) return hit;
  const { rows } = await pool.query(
    `SELECT id, COALESCE(section, seat_category_id::text, 'general') AS section
       FROM seats WHERE event_id = $1`,
    [eventId]
  );
  const seats = new Map(rows.map((r) => [r.id, { section: r.section }]));
  const meta = {
    at: Date.now(),
    seats,
    nSeats: Math.max(1, rows.length),
    nSections: Math.max(1, new Set(rows.map((r) => r.section)).size),
  };
  metaCache.set(eventId, meta);
  return meta;
}

/** Size of the account population, fixed when an event's state is created. */
async function population() {
  if (populationCache && Date.now() - populationCache.at < META_TTL_MS) return populationCache.n;
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  populationCache = { at: Date.now(), n: Math.max(2, rows[0]?.n || 2) };
  return populationCache.n;
}

/**
 * Feed one or more seat actions of an account into the engine.
 * actionType: 'seat_view' | 'seat_hold' | 'checkout_start'
 */
export async function recordScarceAction({ eventId, userId, seatIds = [], actionType, ipHash = null }) {
  if (!eventId || !userId || !seatIds.length) return null;
  try {
    const meta = await eventMeta(eventId);
    if (!pccdEngine.eventStates.has(eventId)) {
      // weights 1/(N-1) are fixed from the population at the moment the event state is created
      pccdEngine.getEventState(eventId, Date.now(), {
        nPop: await population(), nSeats: meta.nSeats, nSections: meta.nSections,
      });
    }
    const touched = new Map();
    let summary = null;
    for (const seatId of seatIds) {
      const seat = meta.seats.get(seatId);
      if (!seat) continue;
      const now = Date.now();
      const out = pccdEngine.ingestSync({
        eventId, accountId: userId, serverTsMs: now, actionType,
        resourceId: seatId, sectionId: seat.section,
      });
      if (out?.skipped) continue;
      summary = out.summary;
      for (const [k, v] of out.touched) touched.set(k, v);
      pool.query(
        `INSERT INTO p2_actions (run_id, event_id, account_id, server_ts_ms, t_rel_ms, action_type,
                                 resource_id, section_id, ip_hash, data_origin, metadata)
         VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, 'live', $9)`,
        [eventId, userId, now, now - pccdEngine.getEventState(eventId).t0, actionType,
         seatId, seat.section, ipHash, JSON.stringify({ lnE: summary.lnECoord, level: summary.enforcementLevel })]
      ).catch(() => {});
    }
    await pccdEngine.writeCache(eventId, touched);
    return summary;
  } catch (err) {
    console.warn('PCCD live ingestion skipped:', err?.message || err);
    return null;
  }
}

/** Fire-and-forget wrapper for request handlers. */
export function recordScarceActionAsync(args) {
  recordScarceAction(args).catch(() => {});
}

// bound the memory of the live engine: drop events with no activity for six hours
setInterval(() => pccdEngine.evictIdle(), 60 * 60 * 1000).unref?.();

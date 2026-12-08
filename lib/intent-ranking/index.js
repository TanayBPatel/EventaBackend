/**
 * @tanaybpatel/intent-ranking
 *
 * Session-aware intent re-ranking for search and discovery feeds.
 *
 * Why this exists
 * ---------------
 * Classic relevance scores are session-blind: two users issuing the same query
 * receive the same ordering even if one of them just spent 40 seconds inspecting
 * a specific event. Eventa blends a bounded "session intent boost" into the base
 * relevance so recent, high-intent interactions (CART > CLICK > VIEW) can lift a
 * result without letting personalization overwhelm textual relevance.
 *
 * The module is dependency-free so it can be reused by any search stack.
 *
 * @module @tanaybpatel/intent-ranking
 */

/** Relative intent weight of each tracked interaction. */
export const INTERACTION_STRENGTH = Object.freeze({
  VIEW: 0.2,
  CLICK: 0.5,
  PAN: 0.3,
  HOVER: 0.15,
  CART: 0.8,
  BOOK: 1.0,
});

/**
 * Exponential half-life constant, in seconds (τ = 300s).
 * After 5 minutes an interaction retains ~37% (1/e) of its weight.
 */
export const RECENCY_DECAY_SECONDS = 300;

/**
 * Map a telemetry action name to its intent strength.
 *
 * @param {string} actionType - e.g. "VIEW", "CLICK", "CART", "BOOK".
 * @returns {number} Strength in [0.1, 1.0].
 */
export const getInteractionStrength = (actionType) => {
  return INTERACTION_STRENGTH[String(actionType || '').toUpperCase()] || 0.1;
};

/**
 * Exponential recency decay.
 *
 * Why exponential: intent fades smoothly rather than falling off a cliff, and
 * the single τ parameter is easy to explain to product and research reviewers.
 *
 * @param {number} ageSeconds - Age of the interaction in seconds.
 * @returns {number} Weight in (0, 1].
 */
export const calculateRecencyWeight = (ageSeconds) => {
  if (ageSeconds < 0) return 1;
  return Math.exp(-ageSeconds / RECENCY_DECAY_SECONDS);
};

/**
 * Aggregate strengths × recency for a single event.
 *
 * @param {Array<{click_timestamp?: number, timestamp?: number, action_type?: string, actionType?: string}>} interactions
 * @param {number} [nowMs=Date.now()] - Injectable clock for deterministic tests.
 * @returns {number} Unbounded raw session boost.
 */
export const calculateSessionBoost = (interactions, nowMs = Date.now()) => {
  return interactions.reduce((total, row) => {
    const timestamp = Number(row.click_timestamp || row.timestamp || 0);
    if (!timestamp) return total;

    const ageSeconds = Math.max(0, (nowMs - timestamp) / 1000);
    const strength = getInteractionStrength(row.action_type || row.actionType);
    const recency = calculateRecencyWeight(ageSeconds);

    return total + strength * recency;
  }, 0);
};

/**
 * Build a map of eventId → raw session boost.
 *
 * @param {Array<Object>} telemetryRows - Rows from `user_activity_telemetry` / `user_activities`.
 * @param {number} [nowMs=Date.now()]
 * @returns {Map<string, number>}
 */
export const buildSessionBoostMap = (telemetryRows, nowMs = Date.now()) => {
  const grouped = new Map();

  for (const row of telemetryRows) {
    const eventId = String(row.event_id || row.eventId || row.id || '');
    if (!eventId) continue;

    if (!grouped.has(eventId)) {
      grouped.set(eventId, []);
    }
    grouped.get(eventId).push(row);
  }

  const boosts = new Map();
  for (const [eventId, interactions] of grouped.entries()) {
    boosts.set(eventId, calculateSessionBoost(interactions, nowMs));
  }

  return boosts;
};

/**
 * Resolve the canonical id from an event-like object.
 * @param {Object} event
 * @returns {string|null}
 */
export const getEventIdentifier = (event) => {
  if (!event) return null;
  return String(event.id || event.event_id || event.eventId || '');
};

/**
 * Re-rank events with a bounded session-intent boost.
 *
 * Formula: `final = base + α · tanh(rawBoost)`.
 *
 * Why `tanh`: raw boosts grow without bound as a user keeps clicking, which
 * would eventually let one event dominate the feed. `tanh` saturates smoothly
 * at 1, preserving the base ranking's dominance while still rewarding intent.
 * Alpha is capped at 0.35 to protect relevance from legacy over-weighted values.
 *
 * @param {Array<Object>} events - Candidate events (may carry `_rankingScore`,
 *   `base_score`, or `popularity`).
 * @param {Map<string, number>} sessionBoostMap - Output of {@link buildSessionBoostMap}.
 * @param {number} [alpha=0.25] - Personalization weight.
 * @returns {Array<Object>} Sorted copies with `session_boost`, `normalized_boost`,
 *   `base_score`, and `final_score` fields.
 */
export const rerankEvents = (events, sessionBoostMap, alpha = 0.25) => {
  if (!Array.isArray(events) || events.length === 0) return [];

  // Effective alpha: cap excessive legacy values so session signals don't destroy relevance
  const effectiveAlpha = typeof alpha === 'number' && alpha > 1 ? 0.35 : (alpha || 0.25);

  return events
    .map((event, index) => {
      const eventId = getEventIdentifier(event);
      const sessionBoost = eventId ? Number(sessionBoostMap.get(eventId) || 0) : 0;

      // Stage 1 base score: engine ranking score (0 to 1), or normalized popularity
      let baseScore;
      if (typeof event._rankingScore === 'number' && !isNaN(event._rankingScore)) {
        baseScore = event._rankingScore;
      } else if (typeof event.base_score === 'number' && !isNaN(event.base_score)) {
        baseScore = event.base_score;
      } else if (typeof event.popularity === 'number' && event.popularity > 0) {
        // Log-scale popularity to 0-1 to avoid raw popularity obliterating relevance
        baseScore = Math.min(1.0, Math.log10(event.popularity + 1) / 3.0);
      } else {
        baseScore = Math.max(0.1, 1.0 - (index / Math.max(events.length, 1)) * 0.8);
      }

      // Normalized bounded session boost: smoothly scaled to [0, 1)
      const normalizedBoost = sessionBoost > 0 ? Math.tanh(sessionBoost) : 0;

      // Stage 2 score: base relevance dominates; session boost provides controlled personalization
      const finalScore = baseScore + effectiveAlpha * normalizedBoost;

      return {
        ...event,
        session_boost: Number(sessionBoost.toFixed(6)),
        normalized_boost: Number(normalizedBoost.toFixed(6)),
        base_score: Number(baseScore.toFixed(6)),
        final_score: Number(finalScore.toFixed(6)),
      };
    })
    .sort((a, b) => b.final_score - a.final_score);
};

export default {
  INTERACTION_STRENGTH,
  RECENCY_DECAY_SECONDS,
  getInteractionStrength,
  calculateRecencyWeight,
  calculateSessionBoost,
  buildSessionBoostMap,
  getEventIdentifier,
  rerankEvents,
};

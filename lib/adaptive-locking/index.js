/**
 * @tanaybpatel/adaptive-locking
 *
 * Contention-aware lock strategy selection.
 *
 * Why this exists
 * ---------------
 * A single locking policy is always wrong somewhere. Always taking a Redis lock
 * adds a network round-trip to every low-traffic reservation; never taking one
 * allows double-booking during a flash sale. Eventa measures two cheap signals
 * (per-event arrival rate and global concurrent bookers) and selects the lightest
 * strategy that is still safe:
 *
 * | Contention | Strategy | Mechanism                                             |
 * |------------|----------|-------------------------------------------------------|
 * | LOW        | `NONE`   | Optimistic DB check; zero distributed-lock overhead   |
 * | MEDIUM     | `SOFT`   | Redis `SET NX EX` lease + optimistic DB verification  |
 * | HIGH       | `HARD`   | Postgres `FOR UPDATE NOWAIT` fast-fail row lock       |
 *
 * The decision function is pure and dependency-free so the policy can be tested
 * deterministically and reused outside Eventa.
 *
 * @module @tanaybpatel/adaptive-locking
 */

/** Weight applied to localized event demand relative to global concurrency. */
export const EVENT_DEMAND_WEIGHT = 2;

/** Upper bound (inclusive) of the LOW band for the blended score. */
export const LOW_SCORE_MAX = 4;

/** Upper bound (exclusive) of the MEDIUM band for the blended score. */
export const MEDIUM_SCORE_MAX = 20;

/** Events with at least this many arrivals in the 10s window are treated as high demand. */
export const HIGH_EVENT_DEMAND = 10;

/** LOW requires both a low blended score and a genuinely quiet event. */
export const LOW_EVENT_DEMAND_MAX = 2;

/**
 * Blend localized demand with global concurrency.
 *
 * `C = 2 · D + A` where `D` is requests to this event in the last 10 seconds and
 * `A` is the number of active booking connections.
 *
 * Why weight `D` twice: contention on a *specific seat* is what causes double
 * booking; global concurrency alone (e.g. many people browsing different events)
 * is far less dangerous.
 *
 * @param {{ eventDemand?: number, activeConnections?: number }} signals
 * @returns {number} Non-negative contention score.
 */
export const computeContentionScore = ({ eventDemand = 0, activeConnections = 0 } = {}) => {
  return Number(eventDemand) * EVENT_DEMAND_WEIGHT + Number(activeConnections);
};

/**
 * Classify a contention score into a lock strategy.
 *
 * Boundaries (inclusive/exclusive) are deliberate and mirrored by tests:
 * - LOW:    `C <= 4` **and** `D <= 2`
 * - MEDIUM: `C < 20` **and** `D < 10` (and not LOW)
 * - HIGH:   otherwise
 *
 * @param {number} contentionScore - Output of {@link computeContentionScore}.
 * @param {number} eventDemand - Localized arrivals in the measurement window.
 * @returns {{ strategy: 'NONE'|'SOFT'|'HARD', contentionLevel: 'LOW'|'MEDIUM'|'HIGH' }}
 */
export const classifyContention = (contentionScore, eventDemand = 0) => {
  if (contentionScore <= LOW_SCORE_MAX && eventDemand <= LOW_EVENT_DEMAND_MAX) {
    return { strategy: 'NONE', contentionLevel: 'LOW' };
  }

  if (contentionScore < MEDIUM_SCORE_MAX && eventDemand < HIGH_EVENT_DEMAND) {
    return { strategy: 'SOFT', contentionLevel: 'MEDIUM' };
  }

  return { strategy: 'HARD', contentionLevel: 'HIGH' };
};

/**
 * Decide the lock strategy from measured telemetry.
 *
 * Pure equivalent of Eventa's Redis-backed controller. Callers supply the
 * signals; this function never performs I/O.
 *
 * @param {{ eventDemand?: number, activeConnections?: number, now?: number }} signals
 * @returns {{
 *   strategy: 'NONE'|'SOFT'|'HARD',
 *   contentionLevel: 'LOW'|'MEDIUM'|'HIGH',
 *   contentionScore: number,
 *   eventDemand: number,
 *   activeConnections: number,
 *   timestamp: number
 * }}
 *
 * @example
 * decideLockStrategyFromSignals({ eventDemand: 12, activeConnections: 3 });
 * // → { strategy: 'HARD', contentionLevel: 'HIGH', contentionScore: 27, ... }
 *
 * @example
 * decideLockStrategyFromSignals({ eventDemand: 0, activeConnections: 1 });
 * // → { strategy: 'NONE', contentionLevel: 'LOW', contentionScore: 1, ... }
 */
export const decideLockStrategyFromSignals = ({
  eventDemand = 0,
  activeConnections = 0,
  now = Date.now(),
} = {}) => {
  const demand = Math.max(0, Number(eventDemand) || 0);
  const connections = Math.max(0, Number(activeConnections) || 0);
  const contentionScore = computeContentionScore({
    eventDemand: demand,
    activeConnections: connections,
  });
  const { strategy, contentionLevel } = classifyContention(contentionScore, demand);

  return {
    strategy,
    contentionLevel,
    contentionScore,
    eventDemand: demand,
    activeConnections: connections,
    timestamp: now,
  };
};

export default {
  EVENT_DEMAND_WEIGHT,
  LOW_SCORE_MAX,
  MEDIUM_SCORE_MAX,
  HIGH_EVENT_DEMAND,
  LOW_EVENT_DEMAND_MAX,
  computeContentionScore,
  classifyContention,
  decideLockStrategyFromSignals,
};

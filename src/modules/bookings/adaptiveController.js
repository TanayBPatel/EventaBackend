import redis from '../../config/redis.js';

/**
 * Adaptive Locking Controller
 * Measures actual contention per event and system-wide, producing
 * reproducible runtime metrics for experimental evaluation.
 */

const ACTIVE_BOOKINGS_KEY = 'booking:active_connections';
const EVENT_CONTENTION_PREFIX = 'contention:event:';
const METRICS_LIST_KEY = 'metrics:adaptive_locking';

/**
 * Record a reservation request in a sliding time window (10 seconds)
 * to measure genuine arrival rate / contention for the target event.
 */
export const recordEventDemand = async (eventId) => {
  if (!eventId) return 0;
  const now = Date.now();
  const windowKey = `${EVENT_CONTENTION_PREFIX}${eventId}`;
  try {
    if (redis.status !== 'ready') return 0;
    // Remove timestamps older than 10 seconds (10000ms)
    await redis.zremrangebyscore(windowKey, 0, now - 10000);
    // Add current attempt
    await redis.zadd(windowKey, now, `${now}-${Math.random()}`);
    // Expire window after 20s
    await redis.expire(windowKey, 20);
    // Count attempts in window
    const count = await redis.zcard(windowKey);
    return count;
  } catch (err) {
    console.error('Failed to record event demand:', err?.message || err);
    return 0;
  }
};

/**
 * Increment global active connection count
 */
export const incrementActiveConnections = async () => {
  try {
    if (redis.status !== 'ready') return 0;
    const count = await redis.incr(ACTIVE_BOOKINGS_KEY);
    return count;
  } catch (err) {
    console.error('Failed to increment active connections:', err?.message || err);
    return 0;
  }
};

/**
 * Decrement global active connection count
 */
export const decrementActiveConnections = async () => {
  try {
    if (redis.status !== 'ready') return 0;
    const count = await redis.decr(ACTIVE_BOOKINGS_KEY);
    return Math.max(0, count);
  } catch (err) {
    console.error('Failed to decrement active connections:', err?.message || err);
    return 0;
  }
};

/**
 * Get current active connection count
 */
export const getActiveConnections = async () => {
  try {
    if (redis.status !== 'ready') return 0;
    const count = await redis.get(ACTIVE_BOOKINGS_KEY);
    return parseInt(count || '0', 10);
  } catch (err) {
    console.error('Failed to get active connections:', err?.message || err);
    return 0;
  }
};

/**
 * Decide lock strategy based on measured contention (both event-specific arrival rate and global concurrency)
 * 
 * Contention levels:
 * - LOW (eventDemand <= 2 and activeConnections < 5):
 *     Strategy: 'NONE' (Optimistic DB check, lowest locking overhead)
 * - MEDIUM (eventDemand 3-9 or activeConnections 5-20):
 *     Strategy: 'SOFT' (Fast distributed Redis lock lease + optimistic DB verify)
 * - HIGH (eventDemand >= 10 or activeConnections > 20):
 *     Strategy: 'HARD' (Immediate Postgres FOR UPDATE NOWAIT row lock with fast-fail)
 * 
 * @param {string} eventId
 * @returns {Promise<Object>}
 */
export const decideAdaptiveLockStrategy = async (eventId = null) => {
  const [activeConnections, eventDemand] = await Promise.all([
    getActiveConnections(),
    recordEventDemand(eventId),
  ]);

  // Combined contention score: weighted blend of localized demand and global concurrency
  const contentionScore = eventDemand * 2 + activeConnections;

  let strategy = 'SOFT';
  let contentionLevel = 'MEDIUM';

  if (contentionScore <= 4 && eventDemand <= 2) {
    strategy = 'NONE';
    contentionLevel = 'LOW';
  } else if (contentionScore < 20 && eventDemand < 10) {
    strategy = 'SOFT';
    contentionLevel = 'MEDIUM';
  } else {
    strategy = 'HARD';
    contentionLevel = 'HIGH';
  }

  return {
    strategy,
    contentionLevel,
    contentionScore,
    eventDemand,
    activeConnections,
    timestamp: Date.now(),
  };
};

/**
 * Record measurable runtime metrics for experimental evaluation and research paper
 */
export const recordLockingMetric = async (metricData) => {
  const metricRecord = {
    ...metricData,
    recordedAt: new Date().toISOString(),
  };

  try {
    if (redis.status === 'ready') {
      // Store in Redis rolling list (keep latest 500 records for analysis)
      await redis.lpush(METRICS_LIST_KEY, JSON.stringify(metricRecord));
      await redis.ltrim(METRICS_LIST_KEY, 0, 499);
    }
  } catch (err) {
    console.error('Failed to record locking metric in Redis:', err?.message || err);
  }

  return metricRecord;
};

/**
 * Fetch recorded research metrics for contention-aware locking
 */
export const getRecentLockingMetrics = async (limit = 100) => {
  try {
    if (redis.status !== 'ready') return [];
    const rows = await redis.lrange(METRICS_LIST_KEY, 0, limit - 1);
    return rows.map((r) => {
      try {
        return JSON.parse(r);
      } catch {
        return null;
      }
    }).filter(Boolean);
  } catch (err) {
    console.error('Failed to get locking metrics:', err?.message || err);
    return [];
  }
};

/**
 * Reset active connections counter and metrics (useful for controlled benchmarks)
 */
export const resetActiveConnections = async () => {
  try {
    if (redis.status === 'ready') {
      await redis.del(ACTIVE_BOOKINGS_KEY);
      await redis.del(METRICS_LIST_KEY);
    }
  } catch (err) {
    console.error('Failed to reset active connections:', err?.message || err);
  }
};

export default {
  recordEventDemand,
  incrementActiveConnections,
  decrementActiveConnections,
  getActiveConnections,
  decideAdaptiveLockStrategy,
  recordLockingMetric,
  getRecentLockingMetrics,
  resetActiveConnections,
};

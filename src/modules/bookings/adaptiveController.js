import { redis } from '../../config/redis.js';

/**
 * Adaptive Locking Controller
 * Decides lock strategy based on real-time active connection count
 */

const ACTIVE_BOOKINGS_KEY = 'booking:active_connections';

/**
 * Increment active connection count and return the updated count
 */
export const incrementActiveConnections = async () => {
  try {
    const count = await redis.incr(ACTIVE_BOOKINGS_KEY);
    return count;
  } catch (err) {
    console.error('Failed to increment active connections:', err?.message || err);
    return 0;
  }
};

/**
 * Decrement active connection count and return the updated count
 */
export const decrementActiveConnections = async () => {
  try {
    const count = await redis.decr(ACTIVE_BOOKINGS_KEY);
    return Math.max(0, count); // Ensure non-negative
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
    const count = await redis.get(ACTIVE_BOOKINGS_KEY);
    return parseInt(count || '0', 10);
  } catch (err) {
    console.error('Failed to get active connections:', err?.message || err);
    return 0;
  }
};

/**
 * Decide lock strategy based on active connections
 * 
 * Strategy thresholds:
 * - connections < 10: NO_LOCK (assume no contention)
 * - connections 10-50: SOFT_LOCK (moderate contention, use Redis)
 * - connections >= 50: HARD_LOCK (high contention, use Postgres FOR UPDATE)
 * 
 * @returns {string} Strategy: 'NONE' | 'SOFT' | 'HARD'
 */
export const decideAdaptiveLockStrategy = async () => {
  const activeConnections = await getActiveConnections();

  let strategy = 'SOFT'; // Default
  if (activeConnections < 10) {
    strategy = 'NONE';
  } else if (activeConnections < 50) {
    strategy = 'SOFT';
  } else {
    strategy = 'HARD';
  }

  return {
    strategy,
    activeConnections,
    threshold: activeConnections < 10 ? '<10' : activeConnections < 50 ? '10-50' : '>=50',
  };
};

/**
 * Reset active connections counter (useful for testing)
 */
export const resetActiveConnections = async () => {
  try {
    await redis.del(ACTIVE_BOOKINGS_KEY);
    console.log('✅ Active connections counter reset');
  } catch (err) {
    console.error('Failed to reset active connections:', err?.message || err);
  }
};

export default {
  incrementActiveConnections,
  decrementActiveConnections,
  getActiveConnections,
  decideAdaptiveLockStrategy,
  resetActiveConnections,
};

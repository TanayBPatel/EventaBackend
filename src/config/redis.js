import Redis from 'ioredis';
import { config } from './env.js';

const redisClient = new Redis(config.redis.url, {
  maxRetriesPerRequest: null,
});

redisClient.on('error', (err) => {
  console.error('❌ Redis Client Error:', err);
});

redisClient.on('connect', () => {
  console.log('✅ Redis connected successfully');
});

export const connectRedis = async () => {
  // ioredis connects automatically, but we can check status
  if (redisClient.status !== 'ready' && redisClient.status !== 'connecting') {
    await redisClient.connect();
  }
};

// Seat lock helpers
export const setSeatLock = async (seatId, userId, ttl) => {
  const key = `seat:lock:${seatId}`;
  await redisClient.set(key, userId, 'EX', ttl);
};

/**
 * Atomic non-blocking Redis distributed lock acquisition
 * Returns true if lock was acquired, false if already held by another user
 */
export const acquireSeatLockNX = async (seatId, userId, ttlSeconds = 30) => {
  try {
    if (redisClient.status !== 'ready') return null; // Redis unavailable
    const key = `seat:lock:${seatId}`;
    const result = await redisClient.set(key, userId, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  } catch (err) {
    console.error('acquireSeatLockNX error:', err?.message || err);
    return null; // fallback signal
  }
};

export const getSeatLock = async (seatId) => {
  try {
    if (redisClient.status !== 'ready') return null;
    const key = `seat:lock:${seatId}`;
    return await redisClient.get(key);
  } catch (err) {
    return null;
  }
};

export const removeSeatLock = async (seatId) => {
  try {
    if (redisClient.status !== 'ready') return;
    const key = `seat:lock:${seatId}`;
    await redisClient.del(key);
  } catch (err) {
    console.error('removeSeatLock error:', err?.message || err);
  }
};

export const extendSeatLock = async (seatId, ttl) => {
  const key = `seat:lock:${seatId}`;
  await redisClient.expire(key, ttl);
};

// General cache helpers
export const setCache = async (key, value, ttl = 3600) => {
  await redisClient.set(key, JSON.stringify(value), 'EX', ttl);
};

export const getCache = async (key) => {
  const data = await redisClient.get(key);
  return data ? JSON.parse(data) : null;
};

export const deleteCache = async (key) => {
  await redisClient.del(key);
};

export const deleteCachePattern = async (pattern) => {
  const keys = await redisClient.keys(pattern);
  if (keys.length > 0) {
    await redisClient.del(...keys);
  }
};

export { redisClient as redis };
export default redisClient;

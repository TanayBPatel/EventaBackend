import { createClient } from 'redis';
import { config } from './env.js';

const redisClient = createClient({
  url: config.redis.url,
});

redisClient.on('error', (err) => {
  console.error('❌ Redis Client Error:', err);
});

redisClient.on('connect', () => {
  console.log('✅ Redis connected successfully');
});

export const connectRedis = async () => {
  if (!redisClient.isOpen) {
    await redisClient.connect();
  }
};

// Seat lock helpers
export const setSeatLock = async (seatId, userId, ttl) => {
  const key = `seat:lock:${seatId}`;
  await redisClient.setEx(key, ttl, userId);
};

export const getSeatLock = async (seatId) => {
  const key = `seat:lock:${seatId}`;
  return await redisClient.get(key);
};

export const removeSeatLock = async (seatId) => {
  const key = `seat:lock:${seatId}`;
  await redisClient.del(key);
};

export const extendSeatLock = async (seatId, ttl) => {
  const key = `seat:lock:${seatId}`;
  await redisClient.expire(key, ttl);
};

// General cache helpers
export const setCache = async (key, value, ttl = 3600) => {
  await redisClient.setEx(key, ttl, JSON.stringify(value));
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
    await redisClient.del(keys);
  }
};

export default redisClient;

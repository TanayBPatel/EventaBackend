import { Worker } from 'bullmq';
import { redis } from '../queue/redisSetup.js';
import { pool } from '../config/database.js';

// BullMQ consumer for telemetry and interaction events
// Batch-inserts into user_activity_telemetry and user_activities tables

const telemetryWorker = new Worker(
  'notifications',
  async (job) => {
    const { data, name } = job;

    try {
      if (name === 'telemetry:event') {
        // Insert into user_activity_telemetry
        const { userId, eventId, actionType, timestamp, sessionId, ipHash, userAgentHash, metadata } = data;

        if (!userId || !eventId) {
          console.warn('telemetry:event missing userId or eventId, skipping');
          return;
        }

        await pool.query(
          `INSERT INTO user_activity_telemetry 
           (user_id, event_id, action_type, click_timestamp, session_id, ip_hash, user_agent_hash, metadata, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
          [userId, eventId, actionType, timestamp, sessionId, ipHash, userAgentHash, JSON.stringify(metadata || {})]
        );

        console.log(`✅ Logged telemetry: user=${userId.substring(0, 8)}, event=${eventId.substring(0, 8)}, action=${actionType}`);
      } else if (name === 'interaction:event') {
        // Insert into user_activities
        const { userId, sessionId, eventId, actionType, timestamp, ipHash, userAgentHash, metadata } = data;

        if (!eventId) {
          console.warn('interaction:event missing eventId, skipping');
          return;
        }

        // user_id can be null for anonymous interactions
        await pool.query(
          `INSERT INTO user_activities 
           (user_id, event_id, activity_type, interaction_type, interaction_strength, session_id, timestamp_ms, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
          [
            userId || null,
            eventId,
            actionType.toUpperCase(), // activity_type for backward compat
            actionType.toUpperCase(), // interaction_type for Pillar 4
            getInteractionStrength(actionType),
            sessionId || null,
            timestamp // timestamp_ms
          ]
        );

        console.log(`✅ Logged interaction: action=${actionType}, event=${eventId.substring(0, 8)}`);
      }
    } catch (err) {
      console.error(`❌ Telemetry worker error [${name}]:`, err?.message || err);
      throw err; // Re-throw so BullMQ can retry
    }
  },
  { connection: redis }
);

// Map interaction types to strength scores
function getInteractionStrength(actionType) {
  const strengthMap = {
    'VIEW': 0.2,
    'CLICK': 0.5,
    'PAN': 0.3,
    'HOVER': 0.15,
    'CART': 0.8,
    'BOOK': 1.0,
  };
  return strengthMap[actionType.toUpperCase()] || 0.5;
}

telemetryWorker.on('failed', (job, err) => {
  console.error(`Job ${job.id} failed:`, err?.message || err);
});

telemetryWorker.on('completed', (job) => {
  console.log(`Job ${job.id} completed successfully`);
});

console.log('✅ Telemetry worker started');
export default telemetryWorker;

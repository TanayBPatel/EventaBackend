// consumers/notificationWorker.js
import { Worker } from "bullmq";
import { redis } from "../redisSetup.js";
import { createNotification } from "../../modules/notifications/service.js";

new Worker(
  "notifications",
  async job => {
    const { userId, title, message, type, metadata } = job.data;
    console.log(`[WORKER] Processing notification for user ${userId}: ${title}`);
    
    // Save to DB and Publish to Redis (service handles both now)
    try {
      await createNotification(userId, title, message, type, metadata);
    } catch (err) {
      console.error("Worker failed to create notification:", err);
      // Still publish to redis as fallback if DB fails? 
      // No, better to let Bull retry or handle it.
      throw err;
    }
  },
  { connection: redis }
);

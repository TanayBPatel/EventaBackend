// consumers/notificationWorker.js
import { Worker } from "bullmq";
import { redis } from "../redisSetup.js";

new Worker(
  "notifications",
  async job => {
    const { userId, title, message, type, metadata } = job.data;

    await redis.publish(
      "socket:notification",
      JSON.stringify({
        userId,
        title,
        message,
        type,
        metadata
      })
    );
  },
  { connection: redis }
);

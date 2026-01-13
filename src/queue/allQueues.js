// queues/notification.queue.js
import { Queue } from "bullmq";
import { redis } from "./redisSetup.js";

export const notificationQueue = new Queue("notifications", {
  connection: redis
});

export const emailQueue = new Queue("email", {
  connection: redis
});

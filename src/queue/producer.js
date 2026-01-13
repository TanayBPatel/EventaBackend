// producers/notification.producer.js
import { notificationQueue } from "./allQueues.js";
import { emailQueue } from "./allQueues.js";

export const pushNotificationJob = async payload => {
  await notificationQueue.add("send-notification", payload, {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 }
  });
};
export const pushEmailJob = async payload => {
  await emailQueue.add("send-notification", payload, {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 }
  });
};

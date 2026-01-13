import { notificationQueue ,emailQueue} from "./allQueues.js";

export const scheduleEventReminder = async ({
  userId,
  eventId,
  title,
  startTime,
  email
}) => {
  const eventTime = new Date(startTime).getTime();
//   const delay = eventTime - 24 * 60 * 60 * 1000 - Date.now();
const delay = 1 * 60 * 1000;
  if (delay <= 0) return;

  await notificationQueue.add(
    "event-reminder",
    {
      userId,
      title: "Upcoming Event",
      message: `${title} starts in 24 hours`,
      type: "EVENT_REMINDER",
      metadata: { eventId }
    },
    { delay }
  );

  await emailQueue.add(
    "event-reminder-email",
    {
      userId,
      eventTitle: title,
      eventTime: startTime,
      email
    },
    { delay }
  );
};

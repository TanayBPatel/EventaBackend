/** Event reminders fire this long before the event starts. */
export const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;

/**
 * Milliseconds until the "starts in 24 hours" reminder should fire, or null
 * when no reminder should be scheduled: the start time is missing or invalid,
 * or the event already starts within 24 hours.
 *
 * @param {Date|string|number} startTime Event start (events.start_date).
 * @param {number} [now] Current time in ms, for tests.
 * @returns {number|null}
 */
export const computeReminderDelay = (startTime, now = Date.now()) => {
  if (startTime === null || startTime === undefined || startTime === '') return null;
  const start = startTime instanceof Date ? startTime.getTime() : new Date(startTime).getTime();
  if (!Number.isFinite(start)) return null;
  const delay = start - REMINDER_LEAD_MS - now;
  return delay > 0 ? delay : null;
};

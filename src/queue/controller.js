import { notificationQueue ,emailQueue} from "./allQueues.js";
import { computeReminderDelay } from "../utils/reminders.js";

export { computeReminderDelay, REMINDER_LEAD_MS } from "../utils/reminders.js";

export const scheduleEventReminder = async ({
  userId,
  bookingId,
  eventId,
  title,
  startTime,
  venue,
  email
}) => {
  const delay = computeReminderDelay(startTime);
  if (delay === null) return { scheduled: false };

  // One reminder per booking: BullMQ ignores adds with an existing jobId
  // (custom ids must not contain ":").
  const key = bookingId || `${userId}-${eventId}`;

  await notificationQueue.add(
    "event-reminder",
    {
      userId,
      title: "Upcoming Event",
      message: `${title} starts in 24 hours`,
      type: "EVENT_REMINDER",
      metadata: { eventId, bookingId }
    },
    { delay, jobId: `event-reminder-${key}` }
  );

  if (email) {
    await emailQueue.add(
      "event-reminder-email",
      {
        userId,
        eventTitle: title,
        eventTime: startTime,
        venue,
        email
      },
      { delay, jobId: `event-reminder-email-${key}` }
    );
  }

  return { scheduled: true, delay };
};

// Ticket Transfer Notifications
export const scheduleTransferNotification = async ({
  fromUserId,
  toUserEmail,
  toUserId, // might be null if recipient hasn't registered
  ticketId,
  eventTitle
}) => {
  // Immediate notification to sender
  await notificationQueue.add("transfer-initiated", {
    userId: fromUserId,
    title: "Transfer Initiated",
    message: `Your ticket for "${eventTitle}" has been sent to ${toUserEmail}`,
    type: "TRANSFER_INITIATED",
    metadata: { ticketId }
  });

  // Email to recipient
  await emailQueue.add("transfer-invitation", {
    email: toUserEmail,
    subject: "You've received a ticket!",
    eventTitle,
    ticketId
  });

  // If recipient is registered, notify in-app
  if (toUserId) {
    await notificationQueue.add("transfer-received", {
      userId: toUserId,
      title: "Ticket Received",
      message: `You received a ticket for "${eventTitle}"`,
      type: "TRANSFER_RECEIVED",
      metadata: { ticketId }
    });
  }
};

// Booking Cancellation Notifications
export const scheduleBookingCancellation = async ({
  userId,
  bookingId,
  eventTitle,
  refundAmount,
  email
}) => {
  await notificationQueue.add("booking-cancelled", {
    userId,
    title: "Booking Cancelled",
    message: `Your booking for "${eventTitle}" has been cancelled. Refund: $${refundAmount}`,
    type: "BOOKING_CANCELLED",
    metadata: { bookingId, refundAmount }
  });

  await emailQueue.add("cancellation-email", {
    email,
    subject: "Booking Cancellation Confirmed",
    eventTitle,
    refundAmount
  });
};

// Marketplace Listing Notifications
export const scheduleListingNotification = async ({
  sellerId,
  eventTitle,
  price,
  listingId
}) => {
  await notificationQueue.add("ticket-listed", {
    userId: sellerId,
    title: "Ticket Listed",
    message: `Your ticket for "${eventTitle}" is now listed for $${price}`,
    type: "TICKET_LISTED",
    metadata: { listingId }
  });
};

export const scheduleMarketplacePurchase = async ({
  buyerId,
  sellerId,
  eventTitle,
  price,
  buyerEmail,
  sellerEmail
}) => {
  // Notify buyer
  await notificationQueue.add("marketplace-purchase", {
    userId: buyerId,
    title: "Purchase Successful",
    message: `You bought a ticket for "${eventTitle}" for $${price}`,
    type: "MARKETPLACE_PURCHASE"
  });

  // Notify seller
  await notificationQueue.add("marketplace-sale", {
    userId: sellerId,
    title: "Ticket Sold!",
    message: `Your ticket for "${eventTitle}" was sold for $${price}`,
    type: "MARKETPLACE_SALE"
  });

  // Email confirmations
  await emailQueue.add("marketplace-purchase-email", {
    email: buyerEmail,
    subject: "Purchase Confirmation",
    eventTitle,
    price
  });

  await emailQueue.add("marketplace-sale-email", {
    email: sellerEmail,
    subject: "Your Ticket Sold",
    eventTitle,
    price
  });
};

// Ticket Lock Notifications (24h before event)
export const scheduleTicketLockNotification = async ({
  userId,
  ticketId,
  eventTitle,
  eventDate,
  email
}) => {
  await notificationQueue.add("ticket-locked", {
    userId,
    title: "QR Code Ready",
    message: `Your QR code for "${eventTitle}" is now available`,
    type: "TICKET_LOCKED",
    metadata: { ticketId }
  });

  await emailQueue.add("qr-ready-email", {
    email,
    subject: "Your Event QR Code is Ready",
    eventTitle,
    eventDate
  });
};

// Wallet Transaction Notifications
export const scheduleWalletNotification = async ({
  userId,
  amount,
  type, // 'CREDIT' or 'DEBIT'
  reason,
  email
}) => {
  console.log(`[DEBUG] Scheduling wallet notification for user ${userId}, type: ${type}`);
  const message = type === 'CREDIT' 
    ? `$${amount} credited to your wallet. Reason: ${reason}`
    : `$${amount} debited from your wallet. Reason: ${reason}`;

  // We've moved the in-app notification to be synchronous for instant feedback.
  // This background worker will solely handle the email.

  await emailQueue.add("wallet-email", {
    email,
    subject: "Wallet Transaction",
    message,
    amount,
    type
  });
};

// Event Organizer Notifications
export const scheduleOrganizerNotification = async ({
  organizerId,
  eventTitle,
  type, // 'NEW_BOOKING', 'TICKET_SCAN', etc.
  metadata
}) => {
  const messages = {
    NEW_BOOKING: `New booking for "${eventTitle}"`,
    TICKET_SCAN: `Ticket scanned for "${eventTitle}"`,
    EVENT_STARTING: `"${eventTitle}" is starting in 1 hour`
  };

  await notificationQueue.add("organizer-notification", {
    userId: organizerId,
    title: "Event Update",
    message: messages[type],
    type: `ORGANIZER_${type}`,
    metadata
  });
};

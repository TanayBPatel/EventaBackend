import * as bookingsService from './service.js';
import { validateEvent } from "@polar-sh/sdk/webhooks";

export const handleWebhook = async (req, res) => {
  const webhookSecret = process.env.POLAR_WEBHOOK_SECRET;
  const payload = req.body; // Needs to be raw body
  const headers = req.headers;
  try {
    const event = validateEvent(req.body, req.headers, webhookSecret);

    if (event.type === "order.created") {
      const bookingId = event.data.metadata.bookingId;
      const paymentId = event.data.id; // Polar's order ID

      console.log(`✅ Payment successful for Booking: ${bookingId}`);

      // INTERNAL CALL: Reuse confirmBooking logic
      // Since webhooks don't have a 'req.user', we might need to adjust 
      // confirmBooking to accept just the bookingId if the user is already verified by Polar.
      await bookingsService.confirmBooking(null, bookingId, paymentId, true); 
    }

    res.status(202).send("Accepted");
  } catch (err) {
    console.error("Webhook Error:", err.message);
    res.status(403).send("Invalid Signature");
  }
};
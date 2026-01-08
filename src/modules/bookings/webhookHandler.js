import * as bookingsService from './service.js';
import * as marketplaceService from '../marketplace/service.js';
import { validateEvent } from "@polar-sh/sdk/webhooks";

export const handleWebhook = async (req, res) => {
  const webhookSecret = process.env.POLAR_WEBHOOK_SECRET;
  const payload = req.body; // Needs to be raw body
  const headers = req.headers;
  try {
    const event = validateEvent(req.body, req.headers, webhookSecret);

    if (event.type === "order.created") {
      const metadata = event.data.metadata;
      const paymentId = event.data.id;

      if (metadata.bookingId) {
        console.log(`✅ Payment successful for Booking: ${metadata.bookingId}`);
        await bookingsService.confirmBooking(null, metadata.bookingId, paymentId, true);
      } 
      else if (metadata.listingId) {
        console.log(`✅ Payment successful for Marketplace Listing: ${metadata.listingId}`);
        // We need buyerId. Assuming it was passed in metadata during checkout creation
        const buyerId = metadata.buyerId; 
        if (buyerId) {
           await marketplaceService.completeMarketplacePurchase(metadata.listingId, buyerId, paymentId);
        } else {
           console.error("❌ Marketplace Error: Missing buyerId in metadata");
        }
      }
    }

    res.status(202).send("Accepted");
  } catch (err) {
    console.error("Webhook Error:", err.message);
    res.status(403).send("Invalid Signature");
  }
};
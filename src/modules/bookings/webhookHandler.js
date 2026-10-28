import * as bookingsService from './service.js';
import * as marketplaceService from '../marketplace/service.js';
import { validateEvent } from "@polar-sh/sdk/webhooks";

export const handleWebhook = async (req, res) => {
  const webhookSecret = process.env.POLAR_WEBHOOK_SECRET;
  
  // req.body is a Buffer because we used express.raw({type: 'application/json'}) in routes.js
  const payload = req.body.toString('utf8'); 
  const headers = req.headers;

  console.log("🔔 Webhook Received");

  try {
    // Validate the event using the raw body (string or buffer)
    const event = validateEvent(payload, headers, webhookSecret);

    console.log(`✅ Webhook Verified: ${event.type}`);

    if (event.type === "order.created") {
      const metadata = event.data.metadata;
      const paymentId = event.data.id;

      console.log("📦 Order Metadata:", metadata);

      if (metadata.bookingId) {
        console.log(`🔄 Processing Booking Confirmation: ${metadata.bookingId}`);
        // Pass null for userId (system action), bookingId, paymentId.
        // A paid order may arrive after the local reservation timer expired.
        await bookingsService.confirmBooking(null, metadata.bookingId, paymentId, { allowExpired: true });
        console.log(`✅ Booking Confirmed: ${metadata.bookingId}`);
      } 
      else if (metadata.listingId) {
        console.log(`🔄 Processing Marketplace Purchase: ${metadata.listingId}`);
        const buyerId = metadata.buyerId; 
        if (buyerId) {
           await marketplaceService.completeMarketplacePurchase(metadata.listingId, buyerId, paymentId);
           console.log(`✅ Marketplace Purchase Completed: ${metadata.listingId}`);
        } else {
           console.error("❌ Marketplace Error: Missing buyerId in metadata");
        }
      } else {
        console.warn("⚠️ Order created but no bookingId or listingId in metadata");
      }
    }

    res.status(202).send("Accepted");
  } catch (err) {
    console.error("❌ Webhook Error:", err.message);
    // Return 400 for bad request/signature to inform sender, but don't leak info
    res.status(400).send("Webhook Error");
  }
};
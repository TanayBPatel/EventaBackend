import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { polar } from "../../config/polar.js";
import { subHours } from 'date-fns';
import { adjustBalance, creditSeller } from '../wallet/service.js';
import { scheduleListingNotification, scheduleMarketplacePurchase } from '../../queue/controller.js';

export const listTicketForSale = async (userId, ticketId, price) => {
  return await transaction(async (client) => {
    // 1. Verify Ticket Ownership & Status
    const ticketResult = await client.query(
      `SELECT t.*, e.start_date, e.title as event_title
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       WHERE t.id = $1 AND t.user_id = $2 FOR UPDATE`,
      [ticketId, userId]
    );

    if (ticketResult.rows.length === 0) {
      throw new AppError('Ticket not found or you do not own it', 404);
    }

    const ticket = ticketResult.rows[0];

    if (ticket.status !== 'ACTIVE') {
      throw new AppError(`Cannot list ticket. Status is ${ticket.status}`, 400);
    }
    
    if (ticket.is_locked) {
      throw new AppError('Cannot list locked ticket', 400);
    }
    if (ticket.is_listed) {
      throw new AppError('Ticket is already listed for sale', 400);
    }

    // Check 24h window
    const eventStartDate = new Date(ticket.start_date);
    const lockTime = subHours(eventStartDate, 24);
    if (new Date() >= lockTime) {
      throw new AppError('Cannot list ticket within 24 hours of event', 403);
    }

    // 2. Mark ticket as listed (NOT locked)
    await client.query(
      'UPDATE tickets SET is_listed = true WHERE id = $1',
      [ticketId]
    );

    // 3. Create Listing
    const listingResult = await client.query(
      `INSERT INTO marketplace_listings (ticket_id, seller_id, price, status)
       VALUES ($1, $2, $3, 'ACTIVE')
       RETURNING *`,
      [ticketId, userId, price]
    );
    
    // 4. Schedule listing notification
    await scheduleListingNotification({
      sellerId: userId,
      eventTitle: ticket.event_title,
      price,
      listingId: listingResult.rows[0].id
    });

    return listingResult.rows[0];
  });
};

export const getActiveListings = async () => {
  const result = await pool.query(
    `SELECT ml.*, 
            e.title as event_title, e.start_date, e.venue,
            s.seat_number, s.section, s.row
     FROM marketplace_listings ml
     JOIN tickets t ON ml.ticket_id = t.id
     JOIN events e ON t.event_id = e.id
     JOIN seats s ON t.seat_id = s.id
     WHERE ml.status = 'ACTIVE'
     ORDER BY ml.created_at DESC`
  );
  return result.rows;
};

export const buyTicket = async (listingId, buyerId, buyerEmail, useWallet = false) => {
  if (useWallet) {
    return await transaction(async (client) => {
      // Fetch listing to get price
      const listingResult = await client.query(
        `SELECT ml.* FROM marketplace_listings ml
         WHERE ml.id = $1 AND ml.status = 'ACTIVE' FOR UPDATE`,
        [listingId]
      );
      
      if (listingResult.rows.length === 0) {
        throw new AppError('Listing not found or not active', 404);
      }
      
      const listing = listingResult.rows[0];
      
      if (listing.seller_id === buyerId) {
        throw new AppError('Cannot buy your own ticket', 400);
      }
      
      const price = parseFloat(listing.price);
      
      // 1. Debit Buyer
      await adjustBalance(
        client, 
        buyerId, 
        price, 
        'DEBIT', 
        'PURCHASE', 
        listingId, 
        'MARKETPLACE_LISTING',
        { seller_id: listing.seller_id }
      );
       
      // 2. Complete Purchase (Credit Seller + Transfer Ticket)
      // Pass existing client to maintain atomicity
      await completeMarketplacePurchase(listingId, buyerId, `WALLET_${Date.now()}`, client);
       
      return { success: true, method: 'WALLET', message: 'Purchase completed via Wallet' };
    });
  }

  const listingResult = await pool.query(
    `SELECT ml.*, u.polar_customer_id
     FROM marketplace_listings ml
     LEFT JOIN users u ON u.id = $1
     WHERE ml.id = $2 AND ml.status = 'ACTIVE'`,
    [buyerId, listingId]
  );

  if (listingResult.rows.length === 0) {
    throw new AppError('Listing not found or not active', 404);
  }

  const listing = listingResult.rows[0];
  
  if (listing.seller_id === buyerId) {
    throw new AppError('Cannot buy your own ticket', 400);
  }

  // Create Polar Checkout
  const checkoutParams = {
    products: [process.env.POLAR_PRODUCT_ID], // Reusing same generic product ID
    successUrl: `${process.env.FRONTEND_URL}/marketplace/success?listingId=${listingId}`,
    amount: Math.round(parseFloat(listing.price) * 100),
    currency: 'usd',
    metadata: {
      listingId: listingId,
      buyerId: buyerId // Pass buyer ID to verify later if needed
    }
  };

  if (listing.polar_customer_id) {
    checkoutParams.customerId = listing.polar_customer_id;
  } else {
    checkoutParams.customerEmail = buyerEmail;
  }

  const checkout = await polar.checkouts.create(checkoutParams);
  
  return checkout.url;
};

export const executeMarketplaceTransfer = async (listingId, _paymentId) => {
  return await transaction(async (client) => {
    // 1. Get Listing & Verify
    const listingResult = await client.query(
      `SELECT ml.*, t.user_id as current_owner_id
       FROM marketplace_listings ml
       JOIN tickets t ON ml.ticket_id = t.id
       WHERE ml.id = $1 FOR UPDATE`,
      [listingId]
    );

    if (listingResult.rows.length === 0) {
      throw new AppError('Listing not found', 404);
    }

    const listing = listingResult.rows[0];

    if (listing.status !== 'ACTIVE') {
      console.warn(`Listing ${listingId} already processed. Status: ${listing.status}`);
      return; // Idempotency
    }

    // 2. Mark Listing SOLD
    await client.query(
      "UPDATE marketplace_listings SET status = 'SOLD' WHERE id = $1",
      [listingId]
    );

    // 3. Update Ticket Ownership (Transfer Logic)
    // Note: In a real app, we'd get buyerId from metadata/webhook. 
    // Here we assume the webhook/checkout flow handled user association or we trust the flow.
    // BUT wait, we need the buyer ID to assign the ticket!
    // Polar webhook gives us 'customer_id' or email. We need to resolve that to a user.
    // For this implementation, we will fetch the latest checkout for this listing or rely on metadata.
    // Since this function is called by webhook, let's assume we can't easily pass buyerId unless passed in args.
    // Let's modify the signature to accept buyerId if available, or try to find it.
    
    // *Correction*: We need the Buyer ID to assign the ticket.
    // In handleWebhook, we can extract buyerId from metadata if we added it there.
    // I added `buyerId` to metadata in `buyTicket`. So we should extract it in webhook and pass it here.
    
    // For now, let's assume we update the logic to accept buyerId.
  });
};

// Revised signature to include buyerId and optional existingClient
export const completeMarketplacePurchase = async (listingId, buyerId, paymentId, existingClient = null) => {
  const operation = async (client) => {
    // 1. Fetch listing and ticket details
    const listingResult = await client.query(
      `SELECT ml.*, t.id as ticket_id, t.user_id as seller_id, t.ticket_number, t.event_id, t.seat_id, t.booking_id,
              e.title as event_title, us.email as seller_email, ub.email as buyer_email
       FROM marketplace_listings ml
       JOIN tickets t ON ml.ticket_id = t.id
       JOIN events e ON t.event_id = e.id
       JOIN users us ON t.user_id = us.id
       JOIN users ub ON ub.id = $2
       WHERE ml.id = $1 FOR UPDATE`,
      [listingId, buyerId]
    );

    if (listingResult.rows.length === 0) return; 

    const listing = listingResult.rows[0];

    // Idempotency: If already sold, skip
    if (listing.status === 'SOLD') {
      console.log(`Listing ${listingId} already processed (SOLD). Skipping.`);
      return { idempotency: true };
    }
    
    if (listing.status !== 'ACTIVE') {
         // Could be CANCELLED or other status
         console.warn(`Listing ${listingId} not active. Status: ${listing.status}`);
         return; 
    }

    // 2. Mark listing as SOLD
    await client.query("UPDATE marketplace_listings SET status = 'SOLD' WHERE id = $1", [listingId]);

    // 3. ARCHIVE THE OLD TICKET (Seller loses access completely)
    await client.query(
      "UPDATE tickets SET status = 'TRANSFERRED', is_locked = false, is_listed = false WHERE id = $1",
      [listing.ticket_id]
    );

    // 4. ISSUE A BRAND NEW TICKET FOR THE BUYER (Invalidate & Re-issue)
    const newTicketResult = await client.query(
      `INSERT INTO tickets (booking_id, user_id, event_id, seat_id, ticket_number, status, is_locked, is_listed)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE', false, false)
       RETURNING id`,
      [
        listing.booking_id,
        buyerId,
        listing.event_id,
        listing.seat_id,
        `${listing.ticket_number}-R`
      ]
    );
    
    // 5. Credit Seller (Calculates Fee & Payout internally)
    const { payout, fee } = await creditSeller(
      client,
      listing.seller_id,
      parseFloat(listing.price),
      listing.id,
      listing.seller_email
    );

    // 6. Audit Log for the transfer
    console.log(`✅ Ticket ${listing.ticket_id} transferred. New Ticket ${newTicketResult.rows[0].id} issued to Buyer ${buyerId}. Seller credited ${payout}.`);
    
    // 7. Schedule purchase notifications
    await scheduleMarketplacePurchase({
      buyerId,
      sellerId: listing.seller_id,
      eventTitle: listing.event_title,
      price: listing.price,
      buyerEmail: listing.buyer_email,
      sellerEmail: listing.seller_email
    });
    
    return { 
      newTicketId: newTicketResult.rows[0].id, 
      sellerPayout: payout,
      platformFee: fee 
    };
  };

  if (existingClient) {
    return await operation(existingClient);
  } else {
    return await transaction(operation);
  }
};

export const cancelListing = async (userId, listingId) => {
  return await transaction(async (client) => {
    // 1. Fetch listing and ticket with locking
    const listingResult = await client.query(
      `SELECT ml.*, t.user_id 
       FROM marketplace_listings ml
       JOIN tickets t ON ml.ticket_id = t.id
       WHERE ml.id = $1 AND ml.status = 'ACTIVE' FOR UPDATE`,
      [listingId]
    );

    if (listingResult.rows.length === 0) {
      throw new AppError('Active listing not found', 404);
    }

    const listing = listingResult.rows[0];

    // 2. Verify Ownership
    if (listing.seller_id !== userId) {
      throw new AppError('You are not the seller of this listing', 403);
    }

    // 3. Cancel Listing
    await client.query(
      "UPDATE marketplace_listings SET status = 'CANCELLED' WHERE id = $1",
      [listingId]
    );

    // 4. Unlock Ticket (Set is_listed = false)
    await client.query(
      "UPDATE tickets SET is_listed = false, is_locked = false WHERE id = $1",
      [listing.ticket_id]
    );

    return { message: 'Listing cancelled successfully' };
  });
};

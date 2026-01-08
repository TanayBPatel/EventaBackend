# 🛠️ Pre-Test Preparation

1. Run the SQL in Supabase (the `is_listed` column) if you haven't yet.
2. Restart your server to ensure the new code is loaded.
3. Have a **Ticket ID** ready (Check your `tickets` table for a ticket owned by your "Seller" account).

## Step 1: Login as the SELLER

- **Method**: `POST`
- **URL**: `{{base_url}}/api/auth/login`
- **Body (JSON)**: Seller's credentials.
- **Goal**: Get the `better-auth.session_token` cookie.

## Step 2: List the Ticket for Sale

- **Method**: `POST`
- **URL**: `{{base_url}}/api/marketplace/list`
- **Body (JSON)**:

```json
{
  "ticketId": "PASTE_YOUR_TICKET_UUID_HERE",
  "price": 50.00
}
```

- **Verify**: Check your DB. `is_listed` should be `true` for that ticket, and a new row should appear in `marketplace_listings`.

## Step 3: View the Marketplace (Check if it's visible)

- **Method**: `GET`
- **URL**: `{{base_url}}/api/marketplace`
- **Goal**: Copy the `id` of the Listing (not the ticket ID) from the response.

## Step 4: Login as the BUYER

- **Method**: `POST`
- **URL**: `{{base_url}}/api/auth/login`
- **Body (JSON)**: Buyer's credentials.
- **Goal**: Update your session cookie to the Buyer's account.

## Step 5: Buy the Ticket (Generate Payment Link)

- **Method**: `POST`
- **URL**: `{{base_url}}/api/marketplace/{{listing_id}}/buy`
- **Check**: You should receive a `paymentUrl`.

## Step 6: Simulate the Payment (Browser)

1. Copy the `paymentUrl` and paste it into your browser.
2. Pay using the Polar Sandbox test card.
3. Once successful, it will redirect you to your `/success` page.

## Step 7: The "Moment of Truth" (Verification)

Now, check your database or use Postman to verify:

### Check Tickets (Buyer)
- **URL**: `GET {{base_url}}/api/tickets/`
- **Goal**: The Buyer should now own a brand new ticket with `-R` at the end of the `ticket_number`.

### Check Old Ticket (Seller)
- Look at the original Ticket ID in Supabase. The status should now be `TRANSFERRED`.

### Check Listing
- The status in `marketplace_listings` should now be `SOLD`.
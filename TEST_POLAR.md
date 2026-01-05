## Step-by-Step: Setting up ngrok for the Webhook

Since you are ready to test the "Complete Flow," you need to let Polar's servers talk to your local computer.

1.  **Fire up ngrok**: Open a new terminal and run:

    ```bash
    npx ngrok http 5001
    ```

2.  **Copy the Forwarding URL**: Look for the line that says `Forwarding` and copy the URL (it looks like `https://a1b2-c3d4.ngrok-free.app`).

3.  **Update Polar Dashboard**:
    - Go to **Settings > Developers > Webhooks**.
    - Click **Add Endpoint**.
    - **Endpoint URL**: Paste your ngrok URL and add `/api/bookings/webhook`.
    - **Events**: Select `order.created`.

4.  **Update your `.env`**:
    - Copy the **Webhook Secret** Polar gives you.
    - Paste it into your `.env` file: `POLAR_WEBHOOK_SECRET=whsec_...`

## Testing the "Happy Path"

1.  **Restart your server** so it picks up the new `.env` variables.
2.  Run the **Reserve API** in Postman.
3.  Click the `paymentUrl` in the response.
4.  Complete the payment on the Polar page.
5.  **Check your console!** You should see `Payment received for Booking: c64c44ad...`.
// Mock email service for development
export const sendEmail = async (to, subject, html) => {
  console.log('\n📧 ===== EMAIL SENT =====');
  console.log(`To: ${to}`);
  console.log(`Subject: ${subject}`);
  console.log(`Body:\n${html}`);
  console.log('========================\n');
  
  return { success: true };
};

export const sendBookingConfirmation = async (email, bookingDetails) => {
  const html = `
    <h1>Booking Confirmed! 🎉</h1>
    <p>Your booking has been confirmed.</p>
    <h3>Booking Details:</h3>
    <ul>
      <li>Event: ${bookingDetails.eventTitle}</li>
      <li>Date: ${bookingDetails.eventDate}</li>
      <li>Seats: ${bookingDetails.seats.join(', ')}</li>
      <li>Total Amount: $${bookingDetails.totalAmount}</li>
    </ul>
  `;
  
  return sendEmail(email, 'Booking Confirmation', html);
};

export const sendTicketTransferNotification = async (email, transferDetails) => {
  const html = `
    <h1>Ticket Transfer 🎫</h1>
    <p>You have received a ticket transfer.</p>
    <h3>Transfer Details:</h3>
    <ul>
      <li>Event: ${transferDetails.eventTitle}</li>
      <li>From: ${transferDetails.fromUser}</li>
      <li>Ticket ID: ${transferDetails.ticketId}</li>
    </ul>
  `;
  
  return sendEmail(email, 'Ticket Transfer Received', html);
};

export const sendEventReminder = async (email, eventDetails) => {
  const html = `
    <h1>Event Reminder ⏰</h1>
    <p>Your event is coming up soon!</p>
    <h3>Event Details:</h3>
    <ul>
      <li>Event: ${eventDetails.title}</li>
      <li>Date: ${eventDetails.date}</li>
      <li>Venue: ${eventDetails.venue}</li>
    </ul>
    <p>Your QR code is now available for download.</p>
  `;
  
  return sendEmail(email, 'Event Reminder', html);
};

export const sendTransferInvitation = async (email, transferDetails) => {
  const html = `
    <h1>You've Received a Ticket! 🎁</h1>
    <p>Great news! Someone has sent you a ticket.</p>
    <h3>Ticket Details:</h3>
    <ul>
      <li>Event: ${transferDetails.eventTitle}</li>
      <li>Ticket ID: ${transferDetails.ticketId}</li>
    </ul>
    <p>Log in to your account to view and accept this ticket transfer.</p>
    <a href="${process.env.FRONTEND_URL}/tickets" style="background-color: #4CAF50; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 10px;">View Ticket</a>
  `;
  
  return sendEmail(email, 'You\'ve Received a Ticket!', html);
};

export const sendCancellationEmail = async (email, cancellationDetails) => {
  const html = `
    <h1>Booking Cancelled 🔄</h1>
    <p>Your booking has been successfully cancelled.</p>
    <h3>Cancellation Details:</h3>
    <ul>
      <li>Event: ${cancellationDetails.eventTitle}</li>
      <li>Refund Amount: $${cancellationDetails.refundAmount}</li>
    </ul>
    <p>Your refund will be processed within 5-7 business days.</p>
    <p>If you have any questions, please contact our support team.</p>
  `;
  
  return sendEmail(email, 'Booking Cancellation Confirmed', html);
};

export const sendMarketplacePurchaseEmail = async (email, purchaseDetails) => {
  const html = `
    <h1>Purchase Successful! 🎉</h1>
    <p>Congratulations! You've successfully purchased a ticket from the marketplace.</p>
    <h3>Purchase Details:</h3>
    <ul>
      <li>Event: ${purchaseDetails.eventTitle}</li>
      <li>Amount Paid: $${purchaseDetails.price}</li>
    </ul>
    <p>Your ticket has been added to your account and is ready to use.</p>
    <a href="${process.env.FRONTEND_URL}/tickets" style="background-color: #4CAF50; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 10px;">View My Tickets</a>
  `;
  
  return sendEmail(email, 'Purchase Confirmation', html);
};

export const sendMarketplaceSaleEmail = async (email, saleDetails) => {
  const html = `
    <h1>Your Ticket Has Been Sold! 💰</h1>
    <p>Great news! Your ticket has been successfully sold on the marketplace.</p>
    <h3>Sale Details:</h3>
    <ul>
      <li>Event: ${saleDetails.eventTitle}</li>
      <li>Sale Price: $${saleDetails.price}</li>
    </ul>
    <p>The funds have been credited to your wallet (minus platform fee).</p>
    <a href="${process.env.FRONTEND_URL}/wallet" style="background-color: #4CAF50; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 10px;">View Wallet</a>
  `;
  
  return sendEmail(email, 'Your Ticket Has Been Sold!', html);
};

export const sendQRReadyEmail = async (email, qrDetails) => {
  const html = `
    <h1>Your QR Code is Ready! 📱</h1>
    <p>Your event is approaching! Your ticket QR code is now available.</p>
    <h3>Event Details:</h3>
    <ul>
      <li>Event: ${qrDetails.eventTitle}</li>
      <li>Date: ${qrDetails.eventDate}</li>
    </ul>
    <p><strong>Important:</strong> Your QR code is now locked and ready for entry. You can download it from your tickets page.</p>
    <p>Please have your QR code ready when you arrive at the venue.</p>
    <a href="${process.env.FRONTEND_URL}/tickets" style="background-color: #4CAF50; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 10px;">Download QR Code</a>
  `;
  
  return sendEmail(email, 'Your Event QR Code is Ready', html);
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Builds the wallet transaction email. `type` is 'CREDIT' or 'DEBIT'; the
 * subject and heading say which way the money moved.
 */
export const buildWalletEmail = ({ type, amount, message, reason } = {}) => {
  const isCredit = String(type).toUpperCase() === 'CREDIT';
  const direction = isCredit ? 'credited to' : 'debited from';
  const emoji = isCredit ? '💰' : '💸';
  const summary = `$${amount} ${direction} your Eventa wallet`;
  const detail = message || (reason ? `${summary}. Reason: ${reason}` : summary);

  const html = `
    <h1>${escapeHtml(summary)} ${emoji}</h1>
    <p>${escapeHtml(detail)}</p>
    <h3>Transaction Details:</h3>
    <ul>
      <li>Amount: $${escapeHtml(amount)}</li>
      <li>Type: ${isCredit ? 'Credit' : 'Debit'}</li>
      <li>Status: Completed</li>
    </ul>
    <p>Your wallet has been updated. You can view your complete transaction history in your wallet.</p>
    <a href="${escapeHtml(process.env.FRONTEND_URL)}/wallet" style="background-color: #4CAF50; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 10px;">View Wallet</a>
  `;

  return { subject: summary, html };
};

export const sendWalletEmail = async (email, walletDetails) => {
  const { subject, html } = buildWalletEmail(walletDetails);
  return sendEmail(email, subject, html);
};

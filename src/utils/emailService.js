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



//consumers
import { Worker } from "bullmq";
import { redis } from "../redisSetup.js";
import { sendTestEmail } from '../../email/controller.js';
import { 
  sendEventReminder,
  sendTransferInvitation,
  sendCancellationEmail,
  sendMarketplacePurchaseEmail,
  sendMarketplaceSaleEmail,
  sendQRReadyEmail,
  sendWalletEmail
} from '../../utils/emailService.js';

new Worker(
  "email",
  async job => {
    const { name, data } = job;
    
    try {
      switch (name) {
        case 'event-reminder-email':
          await sendEventReminder(data.email, {
            title: data.eventTitle,
            date: data.eventTime,
            venue: data.venue || 'TBA'
          });
          break;
          
        case 'transfer-invitation':
          await sendTransferInvitation(data.email, {
            eventTitle: data.eventTitle,
            ticketId: data.ticketId
          });
          break;
          
        case 'cancellation-email':
          await sendCancellationEmail(data.email, {
            eventTitle: data.eventTitle,
            refundAmount: data.refundAmount
          });
          break;
          
        case 'marketplace-purchase-email':
          await sendMarketplacePurchaseEmail(data.email, {
            eventTitle: data.eventTitle,
            price: data.price
          });
          break;
          
        case 'marketplace-sale-email':
          await sendMarketplaceSaleEmail(data.email, {
            eventTitle: data.eventTitle,
            price: data.price
          });
          break;
          
        case 'qr-ready-email':
          await sendQRReadyEmail(data.email, {
            eventTitle: data.eventTitle,
            eventDate: data.eventDate
          });
          break;
          
        case 'wallet-email':
          await sendWalletEmail(data.email, {
            message: data.message,
            amount: data.amount,
            type: data.type
          });
          break;
          
        default: {
          console.log(`⚠️ Unknown email job type: ${name}`);
          // Fallback to old behavior for compatibility
          const { userId, title, startTime, email } = data;
          if (email) {
            const subject = `Event Reminder`;
            const message = `Event for UserId: ${userId}, Event title: ${title}, will start at ${startTime}`;
            await sendTestEmail(email, subject, message);
          }
        }
      }
      
      console.log(`✅ Email sent successfully: ${name}`);
    } catch (error) {
      console.error(`❌ Error sending email (${name}):`, error);
      throw error; // Re-throw to mark job as failed
    }
  },
  { connection: redis }
);

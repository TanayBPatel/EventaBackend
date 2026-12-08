# Queue-Based Notifications Implementation

## Overview
All notification and email functions have been implemented using BullMQ queues for asynchronous processing. The entire setup leverages your existing Redis + BullMQ + Socket.io infrastructure.

---

## 📋 New Queue Functions Added to `/src/queue/controller.js`

### 1. **scheduleTransferNotification**
Handles ticket transfer notifications (ready for when transfer feature is implemented).
- **Sends to sender**: Transfer initiated notification
- **Sends to recipient**: Email invitation + in-app notification (if registered)

### 2. **scheduleBookingCancellation**
Notifies users when bookings are cancelled.
- **In-app notification**: Booking cancelled with refund amount
- **Email**: Cancellation confirmation with refund details

### 3. **scheduleListingNotification**
Notifies seller when ticket is listed on marketplace.
- **In-app notification**: Ticket listed confirmation with price

### 4. **scheduleMarketplacePurchase**
Notifies both buyer and seller on marketplace transactions.
- **Buyer**: Purchase success notification + email
- **Seller**: Ticket sold notification + email

### 5. **scheduleTicketLockNotification**
Notifies users when QR code becomes available (24h before event).
- **In-app notification**: QR code ready
- **Email**: QR code availability notice

### 6. **scheduleWalletNotification**
Notifies users on wallet transactions (credit/debit).
- **In-app notification**: Wallet balance update
- **Email**: Transaction confirmation

### 7. **scheduleOrganizerNotification**
Notifies event organizers about event activities.
- **Types supported**: 
  - `NEW_BOOKING`: New booking received
  - `TICKET_SCAN`: Ticket scanned at venue
  - `EVENT_STARTING`: Event starting soon

---

## 🔗 Integration Points

### Bookings Module ([`src/modules/bookings/service.js`](../src/modules/bookings/service.js))
✅ **cancelBooking**: Sends cancellation notification with refund amount  
✅ **confirmBooking**: Notifies organizer of new booking

### Marketplace Module ([`src/modules/marketplace/service.js`](../src/modules/marketplace/service.js))
✅ **listTicketForSale**: Sends listing confirmation to seller  
✅ **completeMarketplacePurchase**: Sends purchase/sale notifications to both parties

### Wallet Module ([`src/modules/wallet/service.js`](../src/modules/wallet/service.js))
✅ **adjustBalance**: Automatically sends wallet transaction notifications  
✅ **creditSeller**: Notifies seller when wallet is credited after sale

### Scan Module ([`src/modules/scan/service.js`](../src/modules/scan/service.js))
✅ **markTicketAsUsed**: Notifies organizer when ticket is scanned

### Ticket Locker Job ([`src/jobs/ticketLocker.js`](../src/jobs/ticketLocker.js))
✅ **lockTickets**: Sends QR code ready notifications 24h before event

---

## 📧 Email Templates Needed

You'll need to implement these email templates in [`src/utils/emailService.js`](../src/utils/emailService.js):

1. `transfer-invitation` - Ticket transfer invitation
2. `cancellation-email` - Booking cancellation confirmation
3. `marketplace-purchase-email` - Buyer purchase confirmation
4. `marketplace-sale-email` - Seller sale confirmation
5. `qr-ready-email` - QR code availability notice
6. `wallet-email` - Wallet transaction notification

---

## 🔄 Queue Flow

```
Service Layer → Queue Controller → BullMQ Queue → Worker → Action
                                                          ↓
                                            Notification Worker → Redis Pub/Sub → Socket.io → User
                                            Email Worker → Email Service → User Inbox
```

---

## 🚀 Benefits

1. **Asynchronous Processing**: No blocking operations, faster API responses
2. **Reliable**: Retries on failure, job persistence
3. **Scalable**: Workers can be scaled independently
4. **Real-time**: Socket.io integration for instant in-app notifications
5. **Consistent**: All notifications follow the same pattern
6. **Observable**: BullBoard UI for monitoring queue health

---

## 🎯 Usage Examples

### Booking Cancellation
```javascript
await scheduleBookingCancellation({
  userId: 'uuid',
  bookingId: 'uuid',
  eventTitle: 'Concert Name',
  refundAmount: 100.00,
  email: 'user@example.com'
});
```

### Marketplace Purchase
```javascript
await scheduleMarketplacePurchase({
  buyerId: 'buyer-uuid',
  sellerId: 'seller-uuid',
  eventTitle: 'Event Name',
  price: 75.00,
  buyerEmail: 'buyer@example.com',
  sellerEmail: 'seller@example.com'
});
```

### Wallet Transaction
```javascript
await scheduleWalletNotification({
  userId: 'uuid',
  amount: 50.00,
  type: 'CREDIT', // or 'DEBIT'
  reason: 'Refund for cancelled booking',
  email: 'user@example.com'
});
```

---

## ⚠️ Notes

1. **Transfer Notifications**: Ready but not integrated (transfer feature doesn't exist yet)
2. **Email Service**: Ensure all email templates are implemented
3. **Worker Status**: Make sure notification and email workers are running
4. **Queue Monitoring**: Use BullBoard at `/admin/queues` to monitor jobs
5. **Wallet Notifications**: Only sent for COMPLETED transactions (not PENDING)

---

## ✅ Testing Checklist

- [ ] Test booking cancellation flow
- [ ] Test marketplace listing notification
- [ ] Test marketplace purchase notifications (buyer + seller)
- [ ] Test wallet credit notification
- [ ] Test wallet debit notification
- [ ] Test organizer notification on new booking
- [ ] Test organizer notification on ticket scan
- [ ] Test QR code ready notification (ticket lock job)
- [ ] Verify Socket.io real-time delivery
- [ ] Verify email delivery
- [ ] Check BullBoard for job status

---

## 🔧 Configuration

All notifications use your existing queue configuration:
- **Redis**: Already configured
- **Notification Queue**: `notificationQueue` from [`src/queue/allQueues.js`](../src/queue/allQueues.js)
- **Email Queue**: `emailQueue` from [`src/queue/allQueues.js`](../src/queue/allQueues.js)
- **Workers**: Running via [`workerNotification.js`](../src/queue/workers/workerNotification.js) and [`workerEmail.js`](../src/queue/workers/workerEmail.js)

---

## 📊 Implementation Status

| Feature | Status | Integrated |
|---------|--------|-----------|
| Booking Cancellation | ✅ Complete | Yes |
| Marketplace Listing | ✅ Complete | Yes |
| Marketplace Purchase | ✅ Complete | Yes |
| Wallet Transactions | ✅ Complete | Yes |
| Ticket Lock (QR Ready) | ✅ Complete | Yes |
| Organizer Notifications | ✅ Complete | Yes |
| Ticket Transfer | ✅ Function Ready | No (feature pending) |

**All implementations complete!** 🎉

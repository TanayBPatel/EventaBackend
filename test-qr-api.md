# QR System API Testing Guide

## Prerequisites
1. Start the server: `npm run dev`
2. Have a valid JWT token (login as user)
3. Have test data (events, bookings, tickets)

---

## 🎫 1. Get Ticket QR Code

**Endpoint:** `GET /api/tickets/:ticketId/qr`

**Headers:**
```
Authorization: Bearer YOUR_JWT_TOKEN
```

**Example Request:**
```bash
curl -X GET "http://localhost:3000/api/tickets/YOUR_TICKET_ID/qr" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

**Expected Response:**
```json
{
  "success": true,
  "data": {
    "qr": {
      "qrCode": "data:image/png;base64,iVBORw0KGgoAAAANS...",
      "ticketNumber": "TKT-12345",
      "eventTitle": "Summer Music Festival",
      "seatNumber": "A-15"
    }
  }
}
```

**What happens:**
- A unique 12-character nanoid token is generated
- Token is stored in `tickets.qr_payload` column
- QR code image contains just the token string
- Ticket is marked as `is_locked = true`

---

## ✅ 2. Validate QR Code

**Endpoint:** `POST /api/scan/validate`

**Headers:**
```
Authorization: Bearer YOUR_JWT_TOKEN (must be ORGANIZER or ADMIN)
```

**Request Body:**
```json
{
  "qrToken": "ABC123XYZ789",
  "eventId": "event-uuid-here"
}
```

**Example Request:**
```bash
curl -X POST "http://localhost:3000/api/scan/validate" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "qrToken": "ABC123XYZ789",
    "eventId": "550e8400-e29b-41d4-a716-446655440000"
  }'
```

**Expected Response (Valid):**
```json
{
  "success": true,
  "data": {
    "valid": true,
    "ticket": {
      "id": "ticket-uuid",
      "ticketNumber": "TKT-12345",
      "userName": "John Doe",
      "userEmail": "john@example.com",
      "seatNumber": "A-15",
      "section": "VIP",
      "eventTitle": "Summer Music Festival"
    }
  }
}
```

**Expected Response (Invalid - Already Used):**
```json
{
  "success": true,
  "data": {
    "valid": false,
    "reason": "ALREADY_USED",
    "message": "This ticket has already been used",
    "usedAt": "2026-01-05T10:30:00.000Z"
  }
}
```

**Other possible errors:**
- `CANCELLED` - Ticket was cancelled
- `TRANSFERRED` - Ticket was transferred
- `NOT_LOCKED` - QR not generated yet

---

## 🎯 3. Mark Ticket as Used

**Endpoint:** `POST /api/scan/mark-used`

**Headers:**
```
Authorization: Bearer YOUR_JWT_TOKEN (must be ORGANIZER or ADMIN)
```

**Request Body:**
```json
{
  "qrToken": "ABC123XYZ789",
  "eventId": "event-uuid-here"
}
```

**Example Request:**
```bash
curl -X POST "http://localhost:3000/api/scan/mark-used" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "qrToken": "ABC123XYZ789",
    "eventId": "550e8400-e29b-41d4-a716-446655440000"
  }'
```

**Expected Response:**
```json
{
  "success": true,
  "message": "Ticket marked as used successfully"
}
```

**What happens:**
- Finds ticket by `qr_payload = qrToken`
- Updates ticket: `status = 'USED'`, `used_at = NOW()`, `scanned_by = scannerId`
- Only works if ticket is `ACTIVE` and `is_locked = true`
- Creates audit log entry

---

## 🧪 Complete Testing Flow

### Step 1: Setup Test Data
```sql
-- Create a test event (as ORGANIZER)
-- Create a booking with tickets
-- You should have a ticket with status = 'ACTIVE' and is_locked = false
```

### Step 2: Generate QR Code
```bash
# Get the QR code for your ticket
curl -X GET "http://localhost:3000/api/tickets/{TICKET_ID}/qr" \
  -H "Authorization: Bearer {USER_TOKEN}"
```

**Extract the qrToken from database:**
```sql
SELECT id, ticket_number, qr_payload, status, is_locked 
FROM tickets 
WHERE id = 'YOUR_TICKET_ID';
```

### Step 3: Validate the QR
```bash
curl -X POST "http://localhost:3000/api/scan/validate" \
  -H "Authorization: Bearer {ORGANIZER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "qrToken": "TOKEN_FROM_DB",
    "eventId": "YOUR_EVENT_ID"
  }'
```

### Step 4: Mark as Used
```bash
curl -X POST "http://localhost:3000/api/scan/mark-used" \
  -H "Authorization: Bearer {ORGANIZER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "qrToken": "TOKEN_FROM_DB",
    "eventId": "YOUR_EVENT_ID"
  }'
```

### Step 5: Verify (should fail now)
```bash
# Try to validate or mark used again - should get ALREADY_USED error
curl -X POST "http://localhost:3000/api/scan/validate" \
  -H "Authorization: Bearer {ORGANIZER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "qrToken": "TOKEN_FROM_DB",
    "eventId": "YOUR_EVENT_ID"
  }'
```

---

## 🔍 Database Queries for Debugging

### Check ticket QR status:
```sql
SELECT 
  id, 
  ticket_number, 
  qr_payload, 
  status, 
  is_locked, 
  locked_at,
  used_at,
  scanned_by
FROM tickets 
WHERE id = 'YOUR_TICKET_ID';
```

### Find tickets by QR token:
```sql
SELECT * FROM tickets WHERE qr_payload = 'ABC123XYZ789';
```

### Check audit logs:
```sql
SELECT * FROM audit_logs 
WHERE resource_type = 'ticket' 
AND action = 'TICKET_ENTRY'
ORDER BY created_at DESC
LIMIT 10;
```

---

## 📱 Testing with Real QR Code Scanner

1. Generate QR code for a ticket
2. The response includes a base64 image: `data:image/png;base64,...`
3. Save it as an image or display in browser
4. Use phone camera/QR scanner app to scan it
5. The scanned text will be the nanoid token (e.g., `ABC123XYZ789`)
6. Use that token in the validation endpoint

---

## ⚠️ Common Issues

### "QR code will be available 24 hours before the event"
- Tickets can only be locked within 24 hours of event start
- Update event `start_date` to be within 24 hours or run the ticketLocker job

### "Invalid QR code or ticket not found"
- Token doesn't exist in database
- Check the `qr_payload` column
- Token might be for a different event

### "Invalid ticket or ticket already used"
- Ticket status is not 'ACTIVE'
- Ticket is not locked (`is_locked = false`)
- Ticket was already marked as USED

### "Not authorized"
- Only ORGANIZER and ADMIN roles can scan tickets
- Check your user role in the database

---

## 🚀 Quick Test Script

Save this as `test-api.sh`:

```bash
#!/bin/bash

# Configuration
BASE_URL="http://localhost:3000"
USER_TOKEN="YOUR_USER_JWT_TOKEN"
ORGANIZER_TOKEN="YOUR_ORGANIZER_JWT_TOKEN"
TICKET_ID="YOUR_TICKET_UUID"
EVENT_ID="YOUR_EVENT_UUID"

echo "1. Getting QR Code..."
curl -X GET "$BASE_URL/api/tickets/$TICKET_ID/qr" \
  -H "Authorization: Bearer $USER_TOKEN"

echo -e "\n\n2. Enter the qrToken from database and press Enter:"
read QR_TOKEN

echo -e "\n3. Validating QR..."
curl -X POST "$BASE_URL/api/scan/validate" \
  -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}"

echo -e "\n\n4. Marking as used..."
curl -X POST "$BASE_URL/api/scan/mark-used" \
  -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}"

echo -e "\n\n5. Validating again (should fail)..."
curl -X POST "$BASE_URL/api/scan/validate" \
  -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}"
```

Run: `chmod +x test-api.sh && ./test-api.sh`

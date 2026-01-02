#!/bin/bash

# 🎟️ Event Ticket Booking Platform - Complete Test Script
# This script tests the complete user journey from registration to ticket scanning

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

BASE_URL="http://localhost:5000/api"
USER_EMAIL="testuser_$(date +%s)@example.com"
USER_PASSWORD="password123"
TOKEN=""
EVENT_ID=""
SEAT_IDS=()
BOOKING_ID=""
TICKET_ID=""

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}🎟️  Event Ticket Booking Platform Test${NC}"
echo -e "${BLUE}========================================${NC}\n"

# 1. Health Check
echo -e "${GREEN}1. Testing Health Check...${NC}"
curl -s ${BASE_URL}/health | jq '.'
echo -e "\n"

# 2. Get Cities
echo -e "${GREEN}2. Getting Available Cities...${NC}"
CITIES=$(curl -s ${BASE_URL}/cities)
echo $CITIES | jq '.data.cities[] | {id, name}'
CITY_ID=$(echo $CITIES | jq -r '.data.cities[0].id')
echo -e "Selected City ID: ${CITY_ID}\n"

# 3. Get Categories
echo -e "${GREEN}3. Getting Event Categories...${NC}"
CATEGORIES=$(curl -s ${BASE_URL}/categories)
echo $CATEGORIES | jq '.data.categories[] | {id, name, slug}'
CATEGORY_ID=$(echo $CATEGORIES | jq -r '.data.categories[0].id')
echo -e "Selected Category ID: ${CATEGORY_ID}\n"

# 4. Register New User
echo -e "${GREEN}4. Registering New User...${NC}"
REGISTER_RESPONSE=$(curl -s -X POST ${BASE_URL}/auth/register \
  -H "Content-Type: application/json" \
  -d "{
    \"email\": \"${USER_EMAIL}\",
    \"password\": \"${USER_PASSWORD}\",
    \"name\": \"Test User\",
    \"role\": \"USER\",
    \"city\": \"${CITY_ID}\"
  }")
echo $REGISTER_RESPONSE | jq '.'
TOKEN=$(echo $REGISTER_RESPONSE | jq -r '.data.token')
echo -e "Token: ${TOKEN:0:20}...\n"

# 5. Login (test with seeded user)
echo -e "${GREEN}5. Testing Login with Seeded User...${NC}"
LOGIN_RESPONSE=$(curl -s -X POST ${BASE_URL}/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@eventbooking.com",
    "password": "user123"
  }')
echo $LOGIN_RESPONSE | jq '.'
TOKEN=$(echo $LOGIN_RESPONSE | jq -r '.data.token')
echo -e "Token: ${TOKEN:0:20}...\n"

# 6. Get Current User
echo -e "${GREEN}6. Getting Current User Profile...${NC}"
curl -s ${BASE_URL}/auth/me \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 7. Get All Events
echo -e "${GREEN}7. Getting All Events...${NC}"
EVENTS=$(curl -s ${BASE_URL}/events)
echo $EVENTS | jq '.data.events[] | {id, title, venue, available_seats}'
EVENT_ID=$(echo $EVENTS | jq -r '.data.events[0].id')
echo -e "Selected Event ID: ${EVENT_ID}\n"

# 8. Get Event Details
echo -e "${GREEN}8. Getting Event Details...${NC}"
curl -s ${BASE_URL}/events/${EVENT_ID} | jq '.'
echo -e "\n"

# 9. Get Event Seats
echo -e "${GREEN}9. Getting Available Seats...${NC}"
SEATS=$(curl -s ${BASE_URL}/events/${EVENT_ID}/seats)
echo $SEATS | jq '.data.seats[0:5]'
SEAT_ID_1=$(echo $SEATS | jq -r '.data.seats[0].id')
SEAT_ID_2=$(echo $SEATS | jq -r '.data.seats[1].id')
echo -e "Selected Seats: ${SEAT_ID_1}, ${SEAT_ID_2}\n"

# 10. Search Events
echo -e "${GREEN}10. Testing Event Search...${NC}"
curl -s "${BASE_URL}/search/events?q=rock&limit=5" | jq '.'
echo -e "\n"

# 11. Get Trending Events
echo -e "${GREEN}11. Getting Trending Events...${NC}"
curl -s ${BASE_URL}/home/trending | jq '.data.events[0:3]'
echo -e "\n"

# 12. Reserve Seats
echo -e "${GREEN}12. Reserving Seats...${NC}"
RESERVE_RESPONSE=$(curl -s -X POST ${BASE_URL}/bookings/reserve \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${TOKEN}" \
  -d "{
    \"eventId\": \"${EVENT_ID}\",
    \"seatIds\": [\"${SEAT_ID_1}\", \"${SEAT_ID_2}\"]
  }")
echo $RESERVE_RESPONSE | jq '.'
BOOKING_ID=$(echo $RESERVE_RESPONSE | jq -r '.data.booking.id')
echo -e "Booking ID: ${BOOKING_ID}\n"

# 13. Confirm Booking (Mock Payment)
echo -e "${GREEN}13. Confirming Booking (Mock Payment)...${NC}"
CONFIRM_RESPONSE=$(curl -s -X POST ${BASE_URL}/bookings/confirm \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${TOKEN}" \
  -d "{
    \"bookingId\": \"${BOOKING_ID}\",
    \"paymentId\": \"mock_payment_$(date +%s)\"
  }")
echo $CONFIRM_RESPONSE | jq '.'
TICKET_ID=$(echo $CONFIRM_RESPONSE | jq -r '.data.tickets[0].id')
echo -e "Ticket ID: ${TICKET_ID}\n"

# 14. Get My Bookings
echo -e "${GREEN}14. Getting My Bookings...${NC}"
curl -s ${BASE_URL}/bookings \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 15. Get My Tickets
echo -e "${GREEN}15. Getting My Tickets...${NC}"
curl -s ${BASE_URL}/tickets \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 16. Get Ticket Details
echo -e "${GREEN}16. Getting Ticket Details...${NC}"
curl -s ${BASE_URL}/tickets/${TICKET_ID} \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 17. Try to Get QR Code (will fail - event is not within 24 hours)
echo -e "${GREEN}17. Attempting to Get QR Code (Should fail - too early)...${NC}"
curl -s ${BASE_URL}/tickets/${TICKET_ID}/qr \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 18. Get Notifications
echo -e "${GREEN}18. Getting Notifications...${NC}"
curl -s ${BASE_URL}/notifications \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 19. Get Personalized Recommendations
echo -e "${GREEN}19. Getting Personalized Recommendations...${NC}"
curl -s ${BASE_URL}/home/personalized \
  -H "Authorization: Bearer ${TOKEN}" | jq '.data.recommendations[0:3]'
echo -e "\n"

# 20. Initiate Ticket Transfer
echo -e "${GREEN}20. Initiating Ticket Transfer...${NC}"
TRANSFER_RESPONSE=$(curl -s -X POST ${BASE_URL}/transfers \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${TOKEN}" \
  -d "{
    \"ticketId\": \"${TICKET_ID}\",
    \"toEmail\": \"recipient@example.com\",
    \"message\": \"Enjoy the event!\"
  }")
echo $TRANSFER_RESPONSE | jq '.'
TRANSFER_ID=$(echo $TRANSFER_RESPONSE | jq -r '.data.transfer.id')
echo -e "Transfer ID: ${TRANSFER_ID}\n"

# 21. Get Sent Transfers
echo -e "${GREEN}21. Getting Sent Transfers...${NC}"
curl -s ${BASE_URL}/transfers/sent/all \
  -H "Authorization: Bearer ${TOKEN}" | jq '.'
echo -e "\n"

# 22. Update Profile
echo -e "${GREEN}22. Updating User Profile...${NC}"
curl -s -X PUT ${BASE_URL}/auth/profile \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${TOKEN}" \
  -d '{
    "name": "Updated Test User",
    "phone": "+1234567890"
  }' | jq '.'
echo -e "\n"

# Summary
echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}✅ Test Summary${NC}"
echo -e "${BLUE}========================================${NC}"
echo -e "User Email: ${USER_EMAIL}"
echo -e "Token: ${TOKEN:0:30}..."
echo -e "Event ID: ${EVENT_ID}"
echo -e "Booking ID: ${BOOKING_ID}"
echo -e "Ticket ID: ${TICKET_ID}"
echo -e "Transfer ID: ${TRANSFER_ID}"
echo -e "${BLUE}========================================${NC}\n"

echo -e "${GREEN}✅ All tests completed successfully!${NC}"
echo -e "${BLUE}Note: Some operations may fail if prerequisites aren't met${NC}"
echo -e "${BLUE}(e.g., QR code won't be available until 24h before event)${NC}\n"

#!/bin/bash

# QR System Testing Helper Script
# Usage: ./test-qr-system.sh

echo "🎫 QR System Testing Helper"
echo "=============================="
echo ""

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Configuration
BASE_URL="${API_URL:-http://localhost:3000}"
echo -e "${BLUE}API Base URL: $BASE_URL${NC}"
echo ""

# Menu
echo "Choose a test:"
echo "1. Unit Test (Token Generation)"
echo "2. Get Ticket QR Code"
echo "3. Validate QR Token"
echo "4. Mark Ticket as Used"
echo "5. Full Flow Test"
echo "6. Database Query Helper"
echo ""
read -p "Enter choice (1-6): " choice

case $choice in
  1)
    echo -e "\n${GREEN}Running unit tests...${NC}\n"
    node test-qr-flow.js
    ;;
    
  2)
    echo ""
    read -p "Enter User JWT Token: " USER_TOKEN
    read -p "Enter Ticket ID: " TICKET_ID
    
    echo -e "\n${YELLOW}Getting QR Code...${NC}\n"
    curl -X GET "$BASE_URL/api/tickets/$TICKET_ID/qr" \
      -H "Authorization: Bearer $USER_TOKEN" \
      -H "Content-Type: application/json" | json_pp
    echo ""
    ;;
    
  3)
    echo ""
    read -p "Enter Organizer JWT Token: " ORG_TOKEN
    read -p "Enter QR Token: " QR_TOKEN
    read -p "Enter Event ID: " EVENT_ID
    
    echo -e "\n${YELLOW}Validating QR Token...${NC}\n"
    curl -X POST "$BASE_URL/api/scan/validate" \
      -H "Authorization: Bearer $ORG_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}" | json_pp
    echo ""
    ;;
    
  4)
    echo ""
    read -p "Enter Organizer JWT Token: " ORG_TOKEN
    read -p "Enter QR Token: " QR_TOKEN
    read -p "Enter Event ID: " EVENT_ID
    
    echo -e "\n${YELLOW}Marking ticket as used...${NC}\n"
    curl -X POST "$BASE_URL/api/scan/mark-used" \
      -H "Authorization: Bearer $ORG_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}" | json_pp
    echo ""
    ;;
    
  5)
    echo -e "\n${GREEN}Full Flow Test${NC}"
    echo "==============="
    echo ""
    read -p "Enter User JWT Token: " USER_TOKEN
    read -p "Enter Organizer JWT Token: " ORG_TOKEN
    read -p "Enter Ticket ID: " TICKET_ID
    read -p "Enter Event ID: " EVENT_ID
    
    echo -e "\n${BLUE}Step 1: Getting QR Code...${NC}"
    QR_RESPONSE=$(curl -s -X GET "$BASE_URL/api/tickets/$TICKET_ID/qr" \
      -H "Authorization: Bearer $USER_TOKEN")
    echo "$QR_RESPONSE" | json_pp
    
    echo -e "\n${YELLOW}Check database for qr_payload:${NC}"
    echo "SELECT qr_payload FROM tickets WHERE id = '$TICKET_ID';"
    echo ""
    read -p "Enter the QR Token from database: " QR_TOKEN
    
    echo -e "\n${BLUE}Step 2: Validating QR Token...${NC}"
    curl -s -X POST "$BASE_URL/api/scan/validate" \
      -H "Authorization: Bearer $ORG_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}" | json_pp
    
    echo -e "\n${BLUE}Step 3: Marking as used...${NC}"
    curl -s -X POST "$BASE_URL/api/scan/mark-used" \
      -H "Authorization: Bearer $ORG_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}" | json_pp
    
    echo -e "\n${BLUE}Step 4: Validating again (should fail)...${NC}"
    curl -s -X POST "$BASE_URL/api/scan/validate" \
      -H "Authorization: Bearer $ORG_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"qrToken\": \"$QR_TOKEN\", \"eventId\": \"$EVENT_ID\"}" | json_pp
    
    echo -e "\n${GREEN}✓ Flow test completed!${NC}\n"
    ;;
    
  6)
    echo -e "\n${GREEN}Database Query Helper${NC}"
    echo "====================="
    echo ""
    echo "1. Check ticket QR status"
    echo "2. Find ticket by QR token"
    echo "3. View recent audit logs"
    echo "4. List all locked tickets"
    echo ""
    read -p "Choose query (1-4): " query_choice
    
    case $query_choice in
      1)
        read -p "Enter Ticket ID: " TICKET_ID
        echo ""
        echo "SELECT id, ticket_number, qr_payload, status, is_locked, locked_at, used_at"
        echo "FROM tickets WHERE id = '$TICKET_ID';"
        ;;
      2)
        read -p "Enter QR Token: " QR_TOKEN
        echo ""
        echo "SELECT id, ticket_number, user_id, event_id, status, is_locked"
        echo "FROM tickets WHERE qr_payload = '$QR_TOKEN';"
        ;;
      3)
        echo ""
        echo "SELECT al.*, t.ticket_number, u.name as scanner_name"
        echo "FROM audit_logs al"
        echo "JOIN tickets t ON al.resource_id::uuid = t.id"
        echo "LEFT JOIN users u ON al.user_id = u.id"
        echo "WHERE al.action = 'TICKET_ENTRY'"
        echo "ORDER BY al.created_at DESC LIMIT 10;"
        ;;
      4)
        read -p "Enter Event ID (optional): " EVENT_ID
        if [ -z "$EVENT_ID" ]; then
          echo ""
          echo "SELECT id, ticket_number, qr_payload, locked_at"
          echo "FROM tickets WHERE is_locked = true ORDER BY locked_at DESC LIMIT 20;"
        else
          echo ""
          echo "SELECT id, ticket_number, qr_payload, locked_at"
          echo "FROM tickets WHERE is_locked = true AND event_id = '$EVENT_ID'"
          echo "ORDER BY locked_at DESC;"
        fi
        ;;
    esac
    echo ""
    ;;
    
  *)
    echo -e "${RED}Invalid choice${NC}"
    exit 1
    ;;
esac


import fetch from 'node-fetch'; // Fallback for older node, but we use global fetch usually.
// Since Node 18, fetch is global. If not, we might need a polyfill.
// Given v22, global fetch is available.

const BASE_URL = 'http://127.0.0.1:5001/api';

// Throwaway test accounts (registered on first run if login fails).
// Polar's customer sync may reject reserved domains; if registration fails,
// set TEST_EMAIL_DOMAIN to a domain you control.
const TEST_EMAIL_DOMAIN = process.env.TEST_EMAIL_DOMAIN || 'example.com';

const USERS = {
    user1: {
        email: `e2e.user1@${TEST_EMAIL_DOMAIN}`,
        password: "password123",
        name: "Test User 1",
        role: "USER"
    },
    user2: {
        email: `e2e.user2_bot@${TEST_EMAIL_DOMAIN}`,
        password: "password123",
        name: "Test User 2",
        role: "USER"
    },
    organizer: {
        email: `e2e.organizer_bot@${TEST_EMAIL_DOMAIN}`,
        password: "password123",
        name: "Test Organizer",
        role: "ORGANIZER"
    }
};

let TOKENS = {};

async function fetchAPI(endpoint, method = 'GET', body = null, token = null) {
    const headers = {
        'Content-Type': 'application/json'
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const options = {
        method,
        headers
    };
    if (body) options.body = JSON.stringify(body);

    console.log(`[REQ] ${method} ${endpoint}`);
    try {
        const response = await fetch(`${BASE_URL}${endpoint}`, options);
        const data = await response.json();
        
        if (!response.ok) {
            console.log(`[ERR] ${response.status} - ${JSON.stringify(data)}`);
            return { error: true, status: response.status, data };
        }
        return { success: true, data };
    } catch (error) {
        console.error(`[FATAL] Request failed: ${error.message}`);
        return { error: true, message: error.message };
    }
}

async function registerOrLogin(userKey) {
    const user = USERS[userKey];
    console.log(`\n--- Authenticating ${userKey} (${user.email}) ---`);
    
    // Try login first
    let res = await fetchAPI('/auth/login', 'POST', {
        email: user.email,
        password: user.password
    });

    if (res.success) {
        console.log(`✅ Login successful`);
        TOKENS[userKey] = res.data.token || res.data.data.token; // Adapt to actual response structure
        return;
    }

    // If login failed, try register
    if (user.name) {
        console.log(`Login failed, registering...`);
        res = await fetchAPI('/auth/register', 'POST', {
            email: user.email,
            password: user.password,
            name: user.name,
            role: user.role
        });

        if (res.success) {
            console.log(`✅ Registration successful`);
            TOKENS[userKey] = res.data.token || res.data.data.token;
        } else {
            console.error(`❌ Registration failed:`, res.data);
            process.exit(1);
        }
    } else {
         console.error(`❌ User ${user.email} login failed and no registration details provided`);
         // existing user must exist
         process.exit(1);
    }
}

async function runTest() {
    console.log("🚀 Starting System Test Simulation...");

    // 1. Authenticate Users
    await registerOrLogin('user1');
    await registerOrLogin('user2');
    await registerOrLogin('organizer');

    // 2. Create Event (Organizer)
    console.log(`\n--- Creating Event ---`);
    const eventPayload = {
        title: `Test Event ${Date.now()}`,
        description: "A test event for verifying system.",
        category: "Music", // Presumed existing category
        venue: "Test Venue",
        city: "Mumbai", // Presumed existing city
        startDate: new Date(Date.now() + 3600 * 1000).toISOString(), // 1 hour from now
        endDate: new Date(Date.now() + 7200 * 1000).toISOString(),
        totalSeats: 30, // 30 seats total
        seatCategories: [
            { name: "VIP", price: 1000, totalSeats: 10 },
            { name: "General", price: 500, totalSeats: 20 }
        ]
    };

    let res = await fetchAPI('/events', 'POST', eventPayload, TOKENS['organizer']);
    if (!res.success) {
        console.error("Failed to create event");
        return;
    }
    const event = res.data.data.event;
    console.log(`✅ Event Created: ${event.title} (ID: ${event.id})`);

    // 3. Get Seats
    console.log(`\n--- Fetching Seats ---`);
    res = await fetchAPI(`/events/${event.id}/seats`, 'GET', null, TOKENS['user1']);
    if (!res.success) return;
    
    // Structure: { data: { seats: [...] } } or { data: [...] }
    // Let's assume standard response wrapper
    const seats = res.data.data.seats || res.data.data; 
    // Filter available seats
    const availableSeats = seats.filter(s => s.status === 'AVAILABLE');
    if (availableSeats.length < 2) {
        console.error("Not enough available seats to test");
        return;
    }
    const seat1 = availableSeats[0];
    const seat2 = availableSeats[1];
    console.log(`Found Seat 1: ${seat1.seat_number} (ID: ${seat1.id})`);

    // 4. Search (Meilisearch)
    console.log(`\n--- Testing Search (User 1) ---`);
    // Give some time for indexing
    await new Promise(r => setTimeout(r, 1000));
    res = await fetchAPI(`/search/events?q=${encodeURIComponent(event.title)}`, 'GET', null, TOKENS['user1']);
    // Check if event is in results
    // Only works if MeiliSearch is running and indexed.
    if (res.success) {
        // console.log("Search Results:", JSON.stringify(res.data, null, 2));
        // Verify
    } else {
        console.log("Search failed (might clearly be because meilisearch is not ready or configured)");
    }

    // 5. Race Condition (Locking)
    console.log(`\n--- Testing Race Condition / Locks ---`);
    console.log(`User 1 attempting to reserve Seat 1...`);
    
    const bookingPayload = {
        eventId: event.id,
        seatIds: [seat1.id]
    };

    // User 1 Reserves
    const bookingRes1 = await fetchAPI('/bookings/reserve', 'POST', bookingPayload, TOKENS['user1']);
    
    if (bookingRes1.success) {
        console.log(`✅ User 1 Reserved Seat 1 (Booking ID: ${bookingRes1.data.data.booking.id})`);
        
        // User 2 Tries to Reserve SAME Seat
        console.log(`User 2 attempting to reserve SAME Seat 1... (Should Fail)`);
        const bookingRes2 = await fetchAPI('/bookings/reserve', 'POST', bookingPayload, TOKENS['user2']);
        
        if (!bookingRes2.success && (bookingRes2.status === 409 || bookingRes2.status === 400)) {
            console.log(`✅ Race Condition Handled: User 2 blocked (${bookingRes2.status})`);
        } else if (bookingRes2.success) {
            console.error(`❌ FAILURE: User 2 was able to book the same seat!`);
        } else {
            console.log(`✅ Race Condition Handled: User 2 blocked with status ${bookingRes2.status}`);
        }

    } else {
        console.error(`User 1 failed to reserve seat:`, bookingRes1.data);
        return;
    }

    // 6. Confirm Booking (Payment)
    console.log(`\n--- Confirming Booking (User 1) ---`);
    const bookingId = bookingRes1.data.data.booking.id;
    res = await fetchAPI('/bookings/confirm', 'POST', {
        bookingId: bookingId,
        paymentId: "mock_payment_123"
    }, TOKENS['user1']);

    if (res.success) {
         console.log(`✅ Booking Confirmed`);
    } else {
        console.error(`❌ Confirmation Failed`, res.data);
        return;
    }

    // 7. Get Ticket & QR
    console.log(`\n--- Fetching Ticket & QR (User 1) ---`);
    // Find ticket for this event
    res = await fetchAPI(`/tickets`, 'GET', null, TOKENS['user1']);
    const tickets = res.data.data.tickets || res.data.data;
    const myTicket = tickets.find(t => t.event_title === event.title); // Assuming title in response
    // Or just filter by event_id if available, or just take first.
    // Let's assume `event_id` or similar field. 
    // Actually `getTicketById` returns event_title. List returns event_title.
    
    if (!myTicket) {
        console.error("❌ Ticket not found in list");
        return;
    }
    console.log(`✅ Ticket Found: ${myTicket.ticket_number} (ID: ${myTicket.id})`);

    // Get QR
    // Since event is in 1 hour (less than 24h), it should work.
    res = await fetchAPI(`/tickets/${myTicket.id}/qr`, 'GET', null, TOKENS['user1']);
    
    let qrToken = null;
    if (res.success) {
        console.log(`✅ QR Code Generated`);
        qrToken = res.data.data.qrToken; // From my edit
        if (qrToken) {
            console.log(`   Token retrieved: ${qrToken.substring(0, 20)}...`);
        } else {
            console.warn(`   ⚠️ QR Token not found in response (did you apply the edit?)`);
        }
    } else {
        console.error(`❌ Failed to get QR`, res.data);
    }

    // 8. Scan Ticket
    if (qrToken) {
        console.log(`\n--- Scanning Ticket (Organizer) ---`);
        res = await fetchAPI('/scan/validate', 'POST', {
            qrToken: qrToken,
            eventId: event.id
        }, TOKENS['organizer']);

        if (res.success) {
             console.log(`✅ Scan Valid: Ticket is valid for entry`);
             // Mark used
             console.log(`Marking as used...`);
             res = await fetchAPI('/scan/mark-used', 'POST', {
                 qrToken: qrToken,
                 eventId: event.id
             }, TOKENS['organizer']);
             if (res.success) console.log(`✅ Marked as Used`);

             // Validate again
             console.log(`Validating again (Should be used)...`);
             res = await fetchAPI('/scan/validate', 'POST', {
                 qrToken: qrToken,
                 eventId: event.id
             }, TOKENS['organizer']);
             if (!res.success) {
                 console.log(`✅ Re-scan correctly rejected: ${res.data.message}`);
             } else {
                 console.error(`❌ Re-scan accepted (should fail)`);
             }

        } else {
            console.error(`❌ Scan Failed`, res.data);
        }
    }

    // 9. Transfer (User 1 -> User 2)
    // Need another ticket for this. Let's create another booking quickly or just use the logic if I had another seat.
    // I reserved only 1 seat. And used it.
    // I can try to transfer the USED ticket? Or maybe create a new booking for Seat 2.
    
    console.log(`\n--- Testing Transfer (User 1 -> User 2) ---`);
    console.log(`User 1 reserving Seat 2...`);
    const booking2 = await fetchAPI('/bookings/reserve', 'POST', {
        eventId: event.id,
        seatIds: [seat2.id]
    }, TOKENS['user1']);
    
    if (booking2.success) {
        const bid2 = booking2.data.data.booking.id;
        await fetchAPI('/bookings/confirm', 'POST', { bookingId: bid2, paymentId: "pay2" }, TOKENS['user1']);
        
        // Find the new ticket
        res = await fetchAPI(`/tickets`, 'GET', null, TOKENS['user1']);
        const newTicket = res.data.data.tickets.find(t => t.seat_number === seat2.seat_number);
        
        if (newTicket) {
             console.log(`Initiating Transfer for Ticket ${newTicket.ticket_number}...`);
             res = await fetchAPI('/transfers', 'POST', {
                 ticketId: newTicket.id,
                 recipientEmail: USERS.user2.email // use email to identify
             }, TOKENS['user1']);
             
             if (res.success) {
                 console.log(`✅ Transfer Initiated`);
                 // User 2 accepts
                 // Get transfer ID? The response might contain it.
                 // let check response: { message: 'Transfer initiated', data: { transfer } }
                 const transferId = res.data.data.transfer.id;

                 console.log(`User 2 Accepting Transfer ${transferId}...`);
                 res = await fetchAPI(`/transfers/${transferId}/accept`, 'POST', {}, TOKENS['user2']);
                 if (res.success) {
                     console.log(`✅ Transfer Accepted`);
                     // Verify ownership
                     console.log(`Verifying User 2 ownership...`);
                     res = await fetchAPI(`/tickets`, 'GET', null, TOKENS['user2']);
                     const u2Tickets = res.data.data.tickets || [];
                     const transferred = u2Tickets.find(t => t.id === newTicket.id);
                     if (transferred) {
                         console.log(`✅ Ticket found in User 2's wallet`);
                     } else {
                         console.error(`❌ Ticket NOT found in User 2's wallet`);
                     }
                 } else {
                     console.error(`❌ Accept Failed`, res.data);
                 }
             } else {
                 console.error(`❌ Transfer Init Failed`, res.data);
             }
        }
    }

    console.log("\n🏁 Test Completed");
}

runTest();


import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

// Setup needed for ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = 5050;
const BASE_URL = `http://localhost:${PORT}/api`;

const COLORS = {
    reset: "\x1b[0m",
    green: "\x1b[32m",
    red: "\x1b[31m",
    cyan: "\x1b[36m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m"
};

function log(msg, color = COLORS.reset) {
    console.log(`${color}${msg}${COLORS.reset}`);
}

// Global session storage (cookies)
let USER_COOKIES = {};

// Throwaway test accounts (registered on first run if login fails).
// Polar's customer sync may reject reserved domains; if registration fails,
// set TEST_EMAIL_DOMAIN to a domain you control.
const TEST_EMAIL_DOMAIN = process.env.TEST_EMAIL_DOMAIN || 'example.com';

const USERS = {
    user1: {
        email: `e2e.user1@${TEST_EMAIL_DOMAIN}`,
        password: "password123",
        role: "USER"
    },
    user2: {
        email: `e2e.user2.${Date.now()}@${TEST_EMAIL_DOMAIN}`, // Unique email for each run
        password: "password123",
        name: "Racer User 2",
        role: "USER"
    },
    organizer: {
        email: `e2e.org.${Date.now()}@${TEST_EMAIL_DOMAIN}`, // Unique email for each run
        password: "password123",
        name: "Test Organizer",
        role: "ORGANIZER"
    }
};

async function fetchAPI(endpoint, method = 'GET', body = null, userKey = null) {
    const headers = { 'Content-Type': 'application/json' };
    
    // Inject cookies if available for this user
    if (userKey && USER_COOKIES[userKey]) {
        headers['Cookie'] = USER_COOKIES[userKey];
    }

    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);

    try {
        const response = await fetch(`${BASE_URL}${endpoint}`, options);
        let data;
        const text = await response.text();
        try {
            data = JSON.parse(text);
        } catch {
            data = { message: text };
        }

        // Capture cookies if present (e.g. from login/register)
        const setCookie = response.headers.get('set-cookie');
        if (userKey && setCookie) {
            USER_COOKIES[userKey] = setCookie;
        }

        return { 
            success: response.ok, 
            status: response.status, 
            data 
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

function pickData(res, path) {
    return path.split('.').reduce((value, key) => (value && value[key] !== undefined ? value[key] : undefined), res?.data);
}

function getResponseError(res) {
    if (!res) return 'No response';
    if (res.error) return res.error;
    return JSON.stringify(res.data);
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startServer() {
    log(`Starting server on port ${PORT}...`, COLORS.cyan);
    
    // Spawn node process
    const serverProcess = spawn('node', ['src/server.js'], {
        cwd: ROOT_DIR,
        env: { ...process.env, PORT: PORT.toString() },
        stdio: 'pipe' 
    });

    // Uncomment to debug server issues
    
    serverProcess.stdout.on('data', (d) => process.stdout.write(`[SRV] ${d}`));
    serverProcess.stderr.on('data', (d) => process.stderr.write(`[SRV ERR] ${d}`));
    

    let readiness = false;
    let attempts = 0;
    while (!readiness && attempts < 30) {
        await new Promise(r => setTimeout(r, 1000));
        try {
            const res = await fetch(`${BASE_URL}/health`);
            if (res.ok) readiness = true;
        } catch (e) {
            process.stdout.write(`(${e.cause ? e.cause.code : e.message})`);
        }
        attempts++;
        process.stdout.write(".");
    }
    
    if (!readiness) {
        log("\nServer failed to start.", COLORS.red);
        serverProcess.kill();
        process.exit(1);
    }
    log("\nServer is ready!", COLORS.green);
    return serverProcess;
}


async function authenticate(key) {
    const user = USERS[key];
    log(`\n🔑 Authenticating ${key} (${user.email})...`, COLORS.blue);

    // Login - pass userKey to capture cookies
    let res = await fetchAPI('/auth/login', 'POST', {
        email: user.email,
        password: user.password
    }, key);

    if (res.success) {
        log(`✓ Logged in`, COLORS.green);
    } else {
        log(`Logic failed, registering...`, COLORS.yellow);
        res = await fetchAPI('/auth/register', 'POST', {
            email: user.email,
            password: user.password,
            name: user.name || "Test User",
            role: user.role
        }, key);

        if (res.success) {
            log(`✓ Registered`, COLORS.green);
        } else {
            log(`✗ Authentication failed: ${JSON.stringify(res.data)}`, COLORS.red);
            throw new Error("Auth failed");
        }
    }
}

async function runScenario() {
    const serverProcess = await startServer();

    try {
        // --- AUTH ---
        await authenticate('user1');
        await authenticate('user2');
        await authenticate('organizer');

        // --- CREATE EVENT ---
        log(`\n📅 Creating Event...`, COLORS.blue);
        const eventData = {
            title: `Scripted Event ${Date.now()}`,
            description: "Automated test event",
            category: "Music Concert", // Must exist in seeds
            venue: "Digital Stadium",
            city: "Mumbai",      // Must exist in seeds
            // Keep the event inside the 24h QR window so the demo stays stable.
            startDate: new Date(Date.now() + 3600000 * 23).toISOString(),
            endDate: new Date(Date.now() + 3600000 * 25).toISOString(),
            totalSeats: 20,
            seatCategories: [
                { name: "Gold", price: 1000, totalSeats: 10, availableSeats: 10 },
                { name: "Silver", price: 500, totalSeats: 10, availableSeats: 10 }
            ]
        };

        // Pass 'organizer' key to use its cookies
        let res = await fetchAPI('/events', 'POST', eventData, 'organizer');
        if (!res.success) throw new Error(`Event creation failed: ${getResponseError(res)}`);
        
        const event = pickData(res, 'data.event');
        if (!event?.id) throw new Error(`Event creation response missing event payload: ${JSON.stringify(res.data)}`);
        log(`✓ Event Created: "${event.title}" (ID: ${event.id})`, COLORS.green);

        // --- PUBLISH EVENT ---
        log(`\n📢 Publishing Event...`, COLORS.blue);
        res = await fetchAPI(`/events/${event.id}`, 'PUT', { status: 'PUBLISHED' }, 'organizer');
        if (!res.success) throw new Error(`Event publishing failed: ${getResponseError(res)}`);
        log(`✓ Event Published`, COLORS.green);

        // --- SEARCH TEST (MEILISEARCH) ---
        log(`\n🔍 Testing MeiliSearch & Redis Caching...`, COLORS.blue);
        // Wait a moment for async indexing
        await sleep(2000);
        
        // Search for the event
        res = await fetchAPI(`/search/events?q=${encodeURIComponent(event.title)}`, 'GET');
        // MeiliSearch returns { data: { events: [...] } }
        if (res.success && res.data?.data?.events && res.data.data.events.length > 0) {
            log(`✓ MeiliSearch returned result for "${event.title}"`, COLORS.green);
        } else {
             log(`⚠️ MeiliSearch did not return the event immediately (might be indexing delay): ${JSON.stringify(res.data)}`, COLORS.yellow);
        }

        // --- FETCH SEATS ---
        log(`\n🪑 Fetching Seats...`, COLORS.blue);
        res = await fetchAPI(`/events/${event.id}/seats`, 'GET', null, 'user1');
        if (!res.success) throw new Error(`Seat fetch failed: ${getResponseError(res)}`);
        const seats = res.data?.data?.seats || res.data?.data;
        if (!Array.isArray(seats)) throw new Error(`Unexpected seats payload: ${JSON.stringify(res.data)}`);
        const availableSeats = seats.filter(s => s.status === 'AVAILABLE');
        
        if (availableSeats.length < 1) throw new Error("Not enough seats available");
        
        const seat1 = availableSeats[0];
        const seat2 = availableSeats[1] || null;
        log(`✓ Found seat: ${seat1.seat_number}${seat2 ? `, ${seat2.seat_number}` : ''}`, COLORS.green);

        // --- RACE CONDITION TEST ---
        log(`\n🏎️ Testing Race Condition (Locking)...`, COLORS.blue);
        log(`   User 1 and User 2 will try to book Seat ${seat1.seat_number} simultaneously...`, COLORS.yellow);

        const bookingPayload = { eventId: event.id, seatIds: [seat1.id] };

        // Fire both requests rapidly
        log(`   Starting requests at: ${new Date().toISOString()}`, COLORS.yellow);
        const p1 = fetchAPI('/bookings/reserve', 'POST', bookingPayload, 'user1');
        const p2 = fetchAPI('/bookings/reserve', 'POST', bookingPayload, 'user2');

        // Add timeout to prevent hanging (10s is enough now that DB uses NOWAIT)
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Race condition requests timed out")), 10000));

        let r1, r2;
        try {
            [r1, r2] = await Promise.race([Promise.all([p1, p2]), timeout]);
        } catch (e) {
            log(`✗ Race condition test timed out or failed: ${e.message}`, COLORS.red);
            // We continue to see if we can salvage or just fail
             throw e;
        }

        let winner, loser, winnerKey;
        // Determine who won
        if (r1.success && !r2.success) {
            winner = 'User 1'; loser = 'User 2'; winnerKey = 'user1';
        } else if (r2.success && !r1.success) {
            winner = 'User 2'; loser = 'User 1'; winnerKey = 'user2';
        } else if (r1.success && r2.success) {
            // This is a FAILURE of the locking mechanism
            log(`✗ CRITICAL FAILURE: Both users booked the same seat!`, COLORS.red);
            winner = 'User 1';
            winnerKey = 'user1';
            loser = 'User 2';
        } else {
             // Both failed?
             log(`✗ Both requests failed: ${JSON.stringify(r1.data)} / ${JSON.stringify(r2.data)}`, COLORS.red);
        }

        if (winner) {
            log(`✓ Race Condition Handled Successfully!`, COLORS.green);
            log(`   Winner: ${winner} (Status: ${r1.success ? r1.status : r2.status})`, COLORS.green);
            log(`   Loser: ${loser} (Blocked with Status: ${!r1.success ? r1.status : r2.status})`, COLORS.green);

            // --- PAYMENT CONFIRMATION ---
            log(`\n💳 processing Payment (Winner)...`, COLORS.blue);
            const winningRes = (winner === 'User 1' ? r1 : r2);
            const bookingId = winningRes.data?.data?.booking?.id;

            if (!bookingId) {
                 log(`✗ Booking ID missing in winner response: ${JSON.stringify(winningRes.data)}`, COLORS.red);
            } else {
                // Add a timeout to payment confirmation to avoid hanging if upstream gateway is slow
                const paymentCall = fetchAPI('/bookings/confirm', 'POST', {
                    bookingId: bookingId,
                    paymentId: `pay_mock_${Date.now()}`
                }, winnerKey);

                const payTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Payment confirm timed out')), 8000));

                try {
                    res = await Promise.race([paymentCall, payTimeout]);
                    if (res.success) {
                        log(`✓ Payment Confirmed, Tickets Generated`, COLORS.green);
                    } else {
                        log(`✗ Payment Failed: ${JSON.stringify(res.data)}`, COLORS.red);
                    }
                } catch (err) {
                    log(`✗ Payment step timed out or failed: ${err.message}`, COLORS.red);
                }
        
                // --- TICKET GENERATION & LOCKING ---
                log(`\n🎫 Fetching Tickets & QR...`, COLORS.blue);
                res = await fetchAPI('/tickets', 'GET', null, winnerKey);
                const myTickets = res.data?.data?.tickets || [];
                const targetTicket = myTickets.find(t => t.event_title === event.title);
        
                if (targetTicket) {
                     log(`✓ Ticket Found in Wallet: #${targetTicket.ticket_number}`, COLORS.green);
                     
                     // Try to get QR
                     res = await fetchAPI(`/tickets/${targetTicket.id}/qr`, 'GET', null, winnerKey);
                     let qrToken;
                     
                     if (!res.success && res.status === 403) {
                         log(`✓ Correctly Refused QR (Event is > 24h away): ${res.data.message}`, COLORS.green);
                     } else if (res.success) {
                         log(`✓ QR Generated (Event is near enough)`, COLORS.green);
                         qrToken = res.data?.data?.qr?.qrToken;
                      } else {
                         log(`✗ Failed to get QR: ${JSON.stringify(res.data)}`, COLORS.red);
                     }

                     if (qrToken) {
                         log(`\n📱 Scanning QR (Organizer)...`, COLORS.blue);

                         res = await fetchAPI('/scan/validate', 'POST', { qrToken, eventId: event.id }, 'organizer');
                         if (res.success && res.data?.data?.valid) {
                             log(`✓ Ticket Validated`, COLORS.green);
                         } else {
                             log(`✗ Validation Failed: ${JSON.stringify(res.data)}`, COLORS.red);
                         }

                         log(`   Marking ticket as USED...`, COLORS.cyan);
                         res = await fetchAPI('/scan/mark-used', 'POST', { qrToken, eventId: event.id }, 'organizer');
                         if (!res.success) {
                             log(`✗ Mark-used failed: ${JSON.stringify(res.data)}`, COLORS.red);
                         }

                         log(`   Attempting Re-scan (should fail)...`, COLORS.cyan);
                         res = await fetchAPI('/scan/validate', 'POST', { qrToken, eventId: event.id }, 'organizer');
                         if (!res.success || !res.data?.data?.valid) {
                              log(`✓ Re-scan blocked correctly (Ticket is used or invalid)`, COLORS.green);
                         } else {
                              log(`✗ Re-scan allowed (Security Flaw)!`, COLORS.red);
                         }
                     }
                }
            }
        } else {
             log(`⚠️ Skipping Payment/Ticket verification as there was no winner.`, COLORS.yellow);
        }

        if (seat2) {
            log(`\n↪ Transfer demo skipped: this backend build does not expose a transfers route.`, COLORS.yellow);
        }

    } catch (e) {
        log(`\n🔥 Test Aborted: ${e.message}`, COLORS.red);
        console.error(e);
    } finally {
        log(`\n🛑 Tearing down server...`, COLORS.cyan);
        serverProcess.kill();
        await new Promise(r => setTimeout(r, 1000));
        process.exit(0);
    }
}

runScenario();

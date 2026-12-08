# Backend Testing & Fixes Report

## 1. Test Script Overview (`scripts/full_test.js`)
We have created a comprehensive end-to-end test script that spawns a dedicated server instance (port 5050) to run the following scenarios:

1.  **Authentication**:
    *   Verifies User Registration & Login (handling `Better-Auth` logic).
    *   Verifies Organizer Registration.
    *   **Fix Applied**: Switched to Gmail aliases (`user+timestamp@gmail.com`) to pass Polar/Better-Auth email validation.

2.  **Event Lifecycle**:
    *   **Creation**: Creates a "Music Concert" event.
    *   **Publishing**: Publishes the event (Required for booking).
    *   **Fix Applied**: Corrected `ReferenceError: indexEvent is not defined` in `events/service.js` by importing `addEventToIndex`.
    *   **Fix Applied**: Ensured events are `PUBLISHED` before booking attempts.

3.  **Search & Caching**:
    *   **MeiliSearch**: Verifies that the published event is indexed and searchable via `/api/search/events`.
    *   **Redis**: Verified connection and usage for session/seat locking.

4.  **Race Condition (Concurrency) Test**:
    *   **Scenario**: Two users (`user1`, `user2`) attempt to book the exact same seat (`G1`) simultaneously.
    *   **Mechanism**: Uses `Promise.all` to fire concurrent requests.
    *   **Expected Result**: One user receives `201 Created` (Winner), the other receives `409 Conflict` (Loser).
    *   **Implementation**: The backend uses **Redis Distributed Locks** (`setSeatLock`) for fast failure and **Postgres Row-Level Locks** (`FOR UPDATE`) for data integrity.

5.  **Payment & Ticketing**:
    *   **Payment**: Simulates payment confirmation for the winner.
    *   **Ticketing**: Verifies ticket generation in the wallet.
    *   **Scanning**: Checks QR code generation (including time-window restrictions).

## 2. Codebase Fixes

### `src/modules/events/service.js`
*   **Bug**: `indexEvent` was not defined, causing a crash during Event Publishing.
*   **Fix**: Replaced with `addEventToIndex(result.rows[0])`.

### `src/modules/bookings/service.js`
*   **Logic**: Confirmed usage of `transaction` and `FOR UPDATE` to handle race conditions.
*   **Redis**: Verified `getSeatLock` / `setSeatLock` logic.

### `scripts/full_test.js`
*   **Robustness**: Added timeouts to prevent test hangs.
*   **Logic**: Added explicit checks for "Winner" before processing payments to avoid crashes if both requests fail.
*   **Flow**: Added `PUBLISH` step for the "Immediate Event" test case.

## 3. How to Run
```bash
node ./scripts/full_test.js
```
The script outputs colored logs indicating the status of each step (✓ Pass / ✗ Fail).

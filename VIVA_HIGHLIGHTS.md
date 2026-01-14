# VIVA Technical Highlights

## 1. Tech Stack & Why It Matters

- **BullMQ + Redis (Asynchronous Processing, Decoupling, Resiliency)**
  - We use BullMQ queues backed by Redis for email sending, notifications, and ticket locking.
  - Instead of doing heavy work inside the HTTP request, we enqueue jobs and return the response quickly.
  - This is **asynchronous processing**: the user does not wait for emails or background tasks to finish.
  - It **decouples** the web API from slow operations and makes the system more **resilient**: if email fails temporarily, the job can retry without affecting the booking flow.

- **MeiliSearch (Instant Search, Typo Tolerance, Fallback)**
  - MeiliSearch provides **instant search** with **typo tolerance**, so users get fast, friendly search results even if they mistype queries.
  - We index events into MeiliSearch whenever an event is created.
  - If MeiliSearch is unavailable, our search service automatically falls back to **PostgreSQL** full-text-style queries.
  - This fallback ensures search **still works** even if the search engine is down, at the cost of some performance.

- **Polar + Webhooks (Payments, Idempotency, Secure Handshake)**
  - Payments are handled via Polar. After checkout, Polar sends a **webhook** (server-to-server callback) to confirm the payment status.
  - We validate webhook signatures to ensure the request is genuinely from Polar (**secure handshake**).
  - Webhooks are implemented with **idempotency** in mind: if the same payment event is delivered multiple times (retries), we detect that the booking is already confirmed and avoid creating duplicate tickets or double-charging.

## 2. Security & Consistency Highlights

- **Atomic Transactions (“Money Out = Ticket In”)**
  - Critical flows (booking confirmation, marketplace purchases, wallet adjustments) run inside database transactions.
  - Within a transaction, either **all** the steps succeed, or **none** do (this is **atomicity**).
  - Example: for a confirmed booking we (1) mark the booking as paid, (2) mark seats as SOLD, (3) create tickets, (4) update event seat counts, and (5) send confirmation. If any step fails, the transaction is rolled back so we never end up with “money out, but no ticket.”

- **Wallet Ledger with Row-Level Locking (No Double-Spend)**
  - Wallet operations use `SELECT ... FOR UPDATE` on the wallet row.
  - This enforces **row-level locking**, so two concurrent debits cannot overspend the same balance.
  - Every change is written as a ledger entry (wallet_transactions), so we have an auditable trail of credits, debits, reasons, and references.

- **Invalidate & Re-Issue Tickets on Resale (Fraud Prevention)**
  - When a ticket is sold on the marketplace, we **invalidate** the seller’s original ticket by marking it as `TRANSFERRED` and unlocking/unlisting it.
  - Then we **re-issue a brand new ticket** for the buyer, with a new ticket ID and ticket number.
  - This “kill old ticket, create new one” approach prevents both parties from using the same QR code and protects against fraud at entry.

## 3. Buzzwords for the Viva

- **Asynchronous Processing** – describe how BullMQ + Redis run heavy tasks outside the request cycle so the UI stays fast.
- **Idempotency** – mention this for webhooks and payment confirmation; repeated signals do not create duplicate side effects.
- **Atomicity** – use this for DB transactions in bookings and wallet flows; operations succeed or fail as one unit.
- **Typo Tolerance** – highlight this for MeiliSearch to show focus on user experience and forgiving search.


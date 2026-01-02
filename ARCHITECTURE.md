#  System Architecture & Flow Diagrams

##  High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         CLIENT (Frontend)                        │
│                    React / Next.js / Mobile App                  │
└─────────────────────────────┬───────────────────────────────────┘
                              │
                              │ HTTP/REST
                              │
┌─────────────────────────────▼───────────────────────────────────┐
│                       EXPRESS.JS SERVER                          │
│                                                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │     Auth     │  │   Events     │  │   Bookings   │          │
│  │  Middleware  │  │   Module     │  │    Module    │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
│                                                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │   Tickets    │  │  Transfers   │  │   Scanning   │          │
│  │   Module     │  │   Module     │  │    Module    │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
└───────────────┬───────────────────────────────┬─────────────────┘
                │                               │
        ┌───────▼────────┐            ┌────────▼────────┐
        │   PostgreSQL   │            │      Redis      │
        │   (Supabase)   │            │  (Seat Locks)   │
        │                │            │                 │
        │  - Users       │            │  - Soft Locks   │
        │  - Events      │            │  - Hard Locks   │
        │  - Bookings    │            │  - Cache        │
        │  - Tickets     │            │                 │
        │  -  Tables   │            └─────────────────┘
        └────────────────┘
                │
        ┌───────▼────────┐            ┌─────────────────┐
        │  MeiliSearch   │            │  Background     │
        │  (Full-Text)   │            │     Jobs        │
        │                │            │                 │
        │  - Event Index │            │  - Seat Release │
        │  - Fast Search │            │  - Ticket Lock  │
        │  - Filters     │            │  - Notifier     │
        └────────────────┘            └─────────────────┘
```

---

## 🎫 Complete User Journey

###  Discovery & Search
```
User → Homepage API
       ↓
    ┌──────────────────────────────┐
    │  Personalized Recommendations │
    │  - Based on city              │
    │  - Past bookings              │
    │  - Popular events             │
    └──────────────────────────────┘
       ↓
    User Searches
       ↓
    MeiliSearch → Fast Results
       ↓
    User Views Event Details
```

###  Seat Selection & Booking
```
User Selects Seats
       ↓
┌──────────────────────────┐
│   SOFT LOCK (0 seconds)  │
│   - Redis lock created    │
│   - DB status updated     │
│   - Timer starts          │
└──────────────────────────┘
       ↓
User Proceeds to Payment
       ↓
┌──────────────────────────┐
│   HARD LOCK (0 minutes)  │
│   - Extended timeout      │
│   - Payment window open   │
│   - Seat reserved         │
└──────────────────────────┘
       ↓
Payment Success
       ↓
┌──────────────────────────┐
│   BOOKING CONFIRMED       │
│   - Seats marked SOLD     │
│   - Tickets generated     │
│   - Email sent            │
│   - Redis locks removed   │
└──────────────────────────┘
```

###  Ticket Management
```
Booking Confirmed
       ↓
┌─────────────────────────────────┐
│         TICKET CREATED           │
│   - Unique ticket number         │
│   - Status: ACTIVE               │
│   - Can be transferred           │
│   - No QR yet                    │
└─────────────────────────────────┘
       ↓
   (Time passes)
       ↓
 Hours Before Event
       ↓
┌─────────────────────────────────┐
│       TICKET LOCKED              │
│   - QR code generated            │
│   - Transfers disabled           │
│   - Status: LOCKED               │
│   - Email reminder sent          │
└─────────────────────────────────┘
       ↓
User Arrives at Venue
       ↓
Organizer Scans QR
       ↓
┌─────────────────────────────────┐
│      VALIDATION PROCESS          │
│   . Verify QR signature         │
│   . Check ticket status         │
│   . Validate event match        │
│   . Check not already used      │
└─────────────────────────────────┘
       ↓
    Valid?
       ↓
┌─────────────────────────────────┐
│        ENTRY GRANTED             │
│   - Status: USED                 │
│   - Timestamp recorded           │
│   - Cannot be used again         │
│   - Audit log created            │
└─────────────────────────────────┘
```

---

## 🔄 Race Condition Prevention

### Scenario: Multiple Users Book Same Seat

```
┌──────────┐                    ┌──────────┐
│  User A  │                    │  User B  │
└────┬─────┘                    └────┬─────┘
     │                               │
     │ . Select Seat #A            │ . Select Seat #A
     │    (same seat)                │    (0.5 sec later)
     ▼                               ▼
┌─────────────────────────────────────────────┐
│           REDIS LOCK CHECK                   │
│                                              │
│  User A:  Lock acquired                   │
│  User B:  Lock exists (User A owns it)    │
└─────────────────────────────────────────────┘
     │                               │
     │                               │
     ▼                               ▼
┌────────────────┐           ┌────────────────┐
│   DB UPDATE    │           │  LOCK FAILED   │
│   (WITH LOCK)  │           │                │
│                │           │  User B sees:  │
│ BEGIN;         │           │  "Seat already │
│ SELECT FOR     │           │   being        │
│   UPDATE;      │           │   booked"      │
│ UPDATE status; │           │                │
│ COMMIT;        │           └────────────────┘
└────────────────┘
     │
     ▼
┌────────────────┐
│  User A gets   │
│  the seat!     │
└────────────────┘

Result: Only User A can book the seat
        User B is notified immediately
        No double booking possible
```

---

## 🎟 Ticket Transfer Flow

```
┌───────────────────────────────────────────────────────────┐
│                    TICKET TRANSFER                         │
└───────────────────────────────────────────────────────────┘

Original Owner                          Recipient
     │                                      │
     │ . Initiates Transfer                │
     ├────────────────────────────────────► │
     │                                      │
     │                                      │ . Receives Email
     │                                      │    & Notification
     │                                      │
     │                                      │ . Accepts Transfer
     │ ◄────────────────────────────────────┤
     │                                      │
     │ . Ownership Changed                 │
     ├────────────────────────────────────► │
     │                                      │
     │ Ticket Status: TRANSFERRED           │ Ticket Status: ACTIVE
     │ Cannot use ticket                    │ Can use ticket


  IMPORTANT: -Hour Rule
    
    h Before Event
         │
         ▼
    ┌─────────────────────┐
    │  Transfers Disabled  │
    │  All pending:        │
    │  → Status: EXPIRED   │
    └─────────────────────┘
```

---

##  QR Code Security

### QR Generation (Server-Side Only)
```
┌─────────────────────────────────────────────────┐
│            QR CODE COMPONENTS                    │
└─────────────────────────────────────────────────┘

ticket_id + event_id + user_id + timestamp
                │
                ▼
        ┌──────────────┐
        │   Hashed &   │
        │   Signed     │
        └──────────────┘
                │
                ▼
        ┌──────────────┐
        │  Base6      │
        │  Encoded     │
        └──────────────┘
                │
                ▼
        ┌──────────────┐
        │  QR Image    │
        │  Generated   │
        └──────────────┘
```

### QR Validation (At Venue)
```
┌─────────────────────────────────────────────────┐
│           VALIDATION CHECKS                      │
└─────────────────────────────────────────────────┘

. Decode QR ────────► Valid Base6? ───► No ──► REJECT
                             │
                            Yes
                             │
. Verify Signature ──► Matches? ───► No ──► REJECT
                             │
                            Yes
                             │
. Check Event Match ──► Correct? ───► No ──► REJECT
                             │
                            Yes
                             │
. Check Ticket Status ──► ACTIVE/LOCKED? ───► No ──► REJECT
                             │
                            Yes
                             │
5. Mark as USED ────────────────────────► ALLOW ENTRY

Result: Can only be used once, cannot be faked
```

---

##  Background Jobs Timeline

```
TIME: T-0 (Event Created)
│
├─ Seats Available
│  Status: AVAILABLE
│
│
TIME: T-h (Day Before Event)
│
├─  TICKET LOCKER JOB RUNS
│  │
│  ├─ Lock all tickets
│  ├─ Generate QR codes
│  ├─ Disable transfers
│  ├─ Send reminders
│  └─ Email notifications
│
│
TIME: T-h (Hour Before Event)
│
├─ 📧 NOTIFICATION SENDER
│  │
│  └─ Final reminders
│
│
TIME: T-0 (Event Starts)
│
├─ 🎫 Scanning begins
│  │
│  └─ QR validation active
│
│
TIME: T+0 (During Event)
│
├─ Continuous scanning
│  Real-time validation
│
│
TIME: T+End (Event Completed)
│
└─ Event Status: COMPLETED
   All tickets: USED/EXPIRED

CONTINUOUS JOBS:
├─ 🔄 Seat Releaser (Every 0s)
│  └─ Free expired locks
│
└─ 📧 Notifier (Every h)
   └─ Send pending notifications
```

---

##  Database Relationships

```
         users
           │
           ├─────────────┐
           │             │
           ▼             ▼
        events      bookings ◄──────┐
           │             │          │
           │             ▼          │
           │      booking_seats     │
           │             │          │
           ▼             ▼          │
     seat_categories   seats        │
           │             │          │
           └─────┬───────┘          │
                 │                  │
                 ▼                  │
              tickets ──────────────┘
                 │
                 ├──────► ticket_transfers
                 │
                 └──────► audit_logs

Additional Tables:
├─ cities
├─ categories  
├─ notifications
└─ user_activities
```

---

##  API Request Flow

```
Client Request
      │
      ▼
┌──────────────┐
│   CORS       │ ← Check origin
└──────┬───────┘
       │
       ▼
┌──────────────┐
│   Helmet     │ ← Security headers
└──────┬───────┘
       │
       ▼
┌──────────────┐
│ Body Parser  │ ← Parse JSON
└──────┬───────┘
       │
       ▼
┌──────────────┐
│   Auth       │ ← Verify JWT
│  Middleware  │
└──────┬───────┘
       │
       ▼
┌──────────────┐
│  Validation  │ ← Check input
└──────┬───────┘
       │
       ▼
┌──────────────┐
│  Controller  │ ← Handle request
└──────┬───────┘
       │
       ▼
┌──────────────┐
│   Service    │ ← Business logic
└──────┬───────┘
       │
       ▼
┌──────────────┐
│   Database   │ ← Query/Update
└──────┬───────┘
       │
       ▼
┌──────────────┐
│   Response   │ ← JSON response
└──────────────┘
       │
       ▼
    Client
```

---

##  Security Layers

```
┌─────────────────────────────────────────────────┐
│              SECURITY LAYERS                     │
└─────────────────────────────────────────────────┘

Layer : Network
  ├─ HTTPS (Production)
  ├─ CORS (Origin whitelist)
  └─ Helmet (Security headers)

Layer : Authentication
  ├─ JWT tokens
  ├─ HttpOnly cookies
  ├─ Token expiration
  └─ Bcrypt password hashing

Layer : Authorization
  ├─ Role-based access (USER/ORGANIZER/ADMIN)
  ├─ Resource ownership checks
  └─ Permission validation

Layer : Input Validation
  ├─ express-validator
  ├─ Type checking
  ├─ Sanitization
  └─ XSS prevention

Layer 5: Database
  ├─ SQL injection protection
  ├─ Parameterized queries
  ├─ Row-level locks
  └─ Transactions

Layer 6: Application
  ├─ Signed QR codes
  ├─ Rate limiting (optional)
  ├─ Audit logging
  └─ Error handling
```

---

##  Scalability Path

```
Current: Monolith
│
├─ Single Node.js server
├─ PostgreSQL
├─ Redis
└─ Background jobs

    ↓ Scale Vertically

Stage : Horizontal Scaling
│
├─ Multiple server instances
├─ Load balancer
├─ Shared Redis
└─ Separate job workers

    ↓ Optimize

Stage : Service Separation
│
├─ Auth Service
├─ Event Service  
├─ Booking Service
├─ Ticket Service
├─ Notification Service
└─ Message Queue (RabbitMQ)

    ↓ Further Scale

Stage : Microservices
│
├─ Each service independent
├─ API Gateway
├─ Service mesh
├─ Event-driven architecture
└─ Container orchestration (K8s)
```

---

##  Your Current Setup

```
 Production-Ready Backend
 7 API Endpoints
  Database Tables
 Race Condition Handling
 Secure QR System
 Background Jobs
 Complete Documentation

Ready for:
→ Frontend Development
→ Production Deployment
→ Real Payment Integration
→ Email Service Integration
→ Further Scaling
```

**Everything is built and ready to use!** 

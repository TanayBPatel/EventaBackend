# 📁 Complete Project Structure

```
rachit/
│
├──  Documentation Files (7 files)
│   ├── INDEX.md                    ⭐ Start here - Documentation navigator
│   ├── QUICKSTART.md              ⭐ Get running in 5 minutes
│   ├── SETUP.md                    Complete setup guide
│   ├── README.md                  ⭐ Full API documentation
│   ├── PROJECT_SUMMARY.md         ⭐ What's been built
│   ├── ARCHITECTURE.md             System architecture & flows
│   └── API_EXAMPLES.sh             API testing commands
│
├── 🧪 Testing Files
│   └── test-complete-flow.sh      ⭐ Automated EE test script
│
├──  Configuration Files
│   ├── package.json                Dependencies & scripts
│   ├── .env                        Your environment variables
│   ├── .env.example                Environment template
│   └── .gitignore                  Git ignore rules
│
└──  Source Code (src/)
    │
    ├──  Entry Points
    │   ├── server.js               ⭐ Main server entry point
    │   └── app.js                  Express app configuration
    │
    ├──  Configuration (config/)
    │   ├── env.js                  Environment config
    │   ├── database.js             PostgreSQL connection
    │   ├── redis.js                Redis connection & helpers
    │   └── meilisearch.js          Search engine setup
    │
    ├── 🛡 Middleware (middleware/)
    │   ├── auth.js                 JWT authentication
    │   ├── errorHandler.js         Error handling & custom errors
    │   └── validator.js            Input validation
    │
    ├──  Utilities (utils/)
    │   ├── jwt.js                  Token generation/verification
    │   ├── encryption.js           Password hashing & QR signing
    │   ├── qrGenerator.js          QR code generation
    │   ├── logger.js               Audit logging
    │   └── emailService.js         Email notifications (mock)
    │
    ├── 🗄 Database (database/)
    │   ├── schema.sql              ⭐ Complete DB schema ( tables)
    │   ├── migrate.js              Migration runner
    │   └── seed.js                 ⭐ Seed data (cities, categories, users)
    │
    ├── ⏰ Background Jobs (jobs/)
    │   ├── seatReleaser.js         Release expired seats (0s interval)
    │   ├── ticketLocker.js         Lock tickets h before (5min interval)
    │   └── notificationSender.js   Send reminders (hr interval)
    │
    └──  Feature Modules (modules/)
        │
        ├──  Authentication (auth/)
        │   ├── routes.js           6 endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          Business logic
        │   └── Routes: register, login, logout, me, profile, change-password
        │
        ├──  Events (events/)
        │   ├── routes.js           7 endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          Event management
        │   └── Routes: CRUD events, seats, my-events
        │
        ├── 💺 Bookings (bookings/)
        │   ├── routes.js           6 endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          ⭐ Race condition handling
        │   └── Routes: reserve, confirm, list, cancel, extend
        │
        ├── 🎫 Tickets (tickets/)
        │   ├── routes.js            endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          Ticket & QR management
        │   └── Routes: list, details, qr, download
        │
        ├── 🔄 Transfers (transfers/)
        │   ├── routes.js           6 endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          Transfer logic
        │   └── Routes: initiate, accept, reject, get, sent, received
        │
        ├── 📱 Scanning (scan/)
        │   ├── routes.js            endpoints (Organizer only)
        │   ├── controller.js       Request handlers
        │   └── service.js          ⭐ QR validation & entry
        │   └── Routes: validate, mark-used, stats, logs
        │
        ├──  Search (search/)
        │   ├── routes.js            endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          MeiliSearch + PostgreSQL
        │   └── Routes: events, suggestions
        │
        ├── 🏠 Home/Recommendations (home/)
        │   ├── routes.js            endpoints
        │   ├── controller.js       Request handlers
        │   └── service.js          ⭐ Personalization logic
        │   └── Routes: personalized, trending, nearby, category
        │
        └── 🔔 Notifications (notifications/)
            ├── routes.js            endpoints
            ├── controller.js       Request handlers
            └── service.js          Notification management
            └── Routes: list, read, read-all, delete
```

##  File Count Summary

```
Total Files: 70+
├── Documentation: 7 files
├── Configuration:  files
├── Source Code: 60+ files
│   ├── Core:  files
│   ├── Config:  files
│   ├── Middleware:  files
│   ├── Utils: 5 files
│   ├── Database:  files
│   ├── Jobs:  files
│   └── Modules: 7 files (9 modules ×  files each)
└── Tests:  files
```

##  Key Files to Start With

### . Run the Server
```bash
src/server.js          # Entry point
```

### . Understand the API
```bash
README.md              # All endpoints
API_EXAMPLES.sh        # Test commands
```

### . Database Setup
```bash
src/database/schema.sql    # Database structure
src/database/seed.js       # Sample data
```

### . Core Features
```bash
src/modules/bookings/service.js    # Race condition handling
src/modules/scan/service.js        # QR validation
src/modules/home/service.js        # Personalization
```

## 🗂 Database Tables ( Tables)

```
Database Schema:
├── users                   User accounts
├── cities                  Available cities
├── categories              Event categories
├── events                  Event listings
├── seat_categories         Pricing tiers
├── seats                   Individual seats
├── bookings                Booking records
├── booking_seats           Booking-seat junction
├── tickets                 Generated tickets
├── ticket_transfers        Transfer records
├── notifications           User notifications
├── audit_logs              System audit trail
└── user_activities         Activity tracking
```

## 📡 API Endpoints (7 Endpoints)

```
Authentication:     6 endpoints
Events:            7 endpoints
Bookings:          6 endpoints
Tickets:            endpoints
Transfers:         6 endpoints
Scanning:           endpoints
Search:             endpoints
Home:               endpoints
Notifications:      endpoints
Utilities:          endpoints
───────────────────────────────
Total:            7 endpoints
```

##  Code Organization Pattern

Each module follows this pattern:
```
module_name/
├── routes.js       → Define API endpoints
├── controller.js   → Handle requests/responses
└── service.js      → Business logic & database
```

## 🔄 Data Flow

```
Request → routes.js → controller.js → service.js → database.js → PostgreSQL
                           ↓
                      Response ← JSON ← Result ← Query
```

##  File Naming Conventions

- **CamelCase**: JavaScript files (e.g., `errorHandler.js`)
- **UPPERCASE.md**: Documentation (e.g., `README.md`)
- **kebab-case**: Scripts (e.g., `test-complete-flow.sh`)
- **.js extension**: All JavaScript files use ES modules

##  Where to Find What

**Authentication logic:** `src/modules/auth/service.js`
**Seat booking logic:** `src/modules/bookings/service.js`
**QR generation:** `src/utils/qrGenerator.js`
**QR validation:** `src/modules/scan/service.js`
**Database queries:** `src/modules/*/service.js`
**API routes:** `src/modules/*/routes.js`
**Error handling:** `src/middleware/errorHandler.js`
**JWT logic:** `src/utils/jwt.js`
**Email service:** `src/utils/emailService.js`
**Background jobs:** `src/jobs/*.js`
**Database schema:** `src/database/schema.sql`

##  Running Different Parts

```bash
# Main server
npm run dev                # Development mode
npm start                  # Production mode

# Database
npm run migrate            # Run migrations
npm run seed               # Seed data

# Background jobs
npm run jobs:seats         # Seat releaser
npm run jobs:tickets       # Ticket locker
npm run jobs:notifications # Notifier

# Testing
./test-complete-flow.sh    # EE test
```

##  Dependencies Overview

**Core:**
- express - Web framework
- pg - PostgreSQL client
- redis - Redis client

**Security:**
- jsonwebtoken - JWT auth
- bcrypt - Password hashing
- helmet - Security headers

**Validation:**
- express-validator - Input validation

**Utilities:**
- qrcode - QR generation
- nanoid - ID generation
- date-fns - Date utilities

**Search:**
- meilisearch - Search engine

**Development:**
- nodemon - Auto-reload
- dotenv - Environment variables

##  Everything You Need

All 70+ files are organized, documented, and ready to use!

Start with: **[INDEX.md](INDEX.md)** for navigation
Then: **[QUICKSTART.md](QUICKSTART.md)** to get running

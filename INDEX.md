#  Documentation Index

Welcome to the Event Ticket Booking Platform! This index will help you navigate all the documentation.

---

##  Getting Started (Start Here!)

. **[QUICKSTART.md](QUICKSTART.md)** ⭐ 
   - Get running in 5 minutes
   - Minimal setup
   - Quick testing

. **[SETUP.md](SETUP.md)**
   - Complete setup guide
   - Database configuration
   - Service setup (Redis, MeiliSearch)
   - Troubleshooting

---

## 📖 Core Documentation

. **[README.md](README.md)** ⭐
   - Full feature list
   - API documentation
   - All 7 endpoints
   - Test accounts
   - Project structure

. **[PROJECT_SUMMARY.md](PROJECT_SUMMARY.md)** ⭐
   - Complete implementation details
   - What has been built
   - Technology stack
   - Database schema
   - Production checklist

5. **[ARCHITECTURE.md](ARCHITECTURE.md)**
   - System architecture diagrams
   - User journey flows
   - Race condition handling
   - QR code security
   - Database relationships
   - Scalability path

---

## 🧪 Testing & Examples

6. **[API_EXAMPLES.sh](API_EXAMPLES.sh)**
   - Copy-paste curl commands
   - All API endpoints
   - Request/response examples

7. **[test-complete-flow.sh](test-complete-flow.sh)** ⭐
   - Automated end-to-end test
   - Complete user journey
   - Run: `./test-complete-flow.sh`

---

## 📁 Code Structure

### Main Files
- `src/server.js` - Server entry point
- `src/app.js` - Express app configuration
- `.env.example` - Environment variables template
- `package.json` - Dependencies

### Configuration (`src/config/`)
- `env.js` - Environment configuration
- `database.js` - PostgreSQL connection
- `redis.js` - Redis connection & helpers
- `meilisearch.js` - Search engine setup

### Middleware (`src/middleware/`)
- `auth.js` - JWT authentication
- `errorHandler.js` - Error handling
- `validator.js` - Input validation

### Utilities (`src/utils/`)
- `jwt.js` - Token generation/verification
- `encryption.js` - Password hashing & QR signatures
- `qrGenerator.js` - QR code generation
- `logger.js` - Audit logging
- `emailService.js` - Email notifications (mock)

### Modules (`src/modules/`)

#### Authentication (`auth/`)
- `routes.js` - Auth routes
- `controller.js` - Request handlers
- `service.js` - Business logic
- 6 endpoints: register, login, logout, me, profile, change-password

#### Events (`events/`)
- `routes.js` - Event routes
- `controller.js` - Request handlers
- `service.js` - Event management logic
- 7 endpoints: CRUD events, seats, my events

#### Bookings (`bookings/`)
- `routes.js` - Booking routes
- `controller.js` - Request handlers
- `service.js` - Booking logic with race condition handling
- 6 endpoints: reserve, confirm, list, details, cancel, extend

#### Tickets (`tickets/`)
- `routes.js` - Ticket routes
- `controller.js` - Request handlers
- `service.js` - Ticket management & QR
-  endpoints: list, details, QR, download

#### Transfers (`transfers/`)
- `routes.js` - Transfer routes
- `controller.js` - Request handlers
- `service.js` - Transfer logic
- 6 endpoints: initiate, accept, reject, get, sent, received

#### Scanning (`scan/`)
- `routes.js` - Scan routes (Organizer only)
- `controller.js` - Request handlers
- `service.js` - QR validation & entry
-  endpoints: validate, mark-used, stats, logs

#### Search (`search/`)
- `routes.js` - Search routes
- `controller.js` - Request handlers
- `service.js` - MeiliSearch + PostgreSQL fallback
-  endpoints: events, suggestions

#### Home (`home/`)
- `routes.js` - Recommendation routes
- `controller.js` - Request handlers
- `service.js` - Personalization logic
-  endpoints: personalized, trending, nearby, category

#### Notifications (`notifications/`)
- `routes.js` - Notification routes
- `controller.js` - Request handlers
- `service.js` - Notification management
-  endpoints: list, read, read-all, delete

### Background Jobs (`src/jobs/`)
- `seatReleaser.js` - Releases expired seat locks (runs every 0s)
- `ticketLocker.js` - Locks tickets h before events (runs every 5min)
- `notificationSender.js` - Sends reminders (runs every hr)

### Database (`src/database/`)
- `schema.sql` - Complete database schema ( tables)
- `migrate.js` - Migration script
- `seed.js` - Seed data script

---

##  Quick Navigation by Task

### I want to...

**Setup the project**
→ Read [QUICKSTART.md](QUICKSTART.md) or [SETUP.md](SETUP.md)

**Understand what's built**
→ Read [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md)

**See all API endpoints**
→ Read [README.md](README.md) → API Documentation section

**Test the APIs**
→ Run `./test-complete-flow.sh` or use [API_EXAMPLES.sh](API_EXAMPLES.sh)

**Understand the architecture**
→ Read [ARCHITECTURE.md](ARCHITECTURE.md)

**See database structure**
→ Look at `src/database/schema.sql`

**Add a new feature**
→ Create new module in `src/modules/` following existing pattern

**Debug an issue**
→ Check `src/utils/logger.js` for audit logs

**Deploy to production**
→ Read [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md) → Production checklist

---

##  Feature Matrix

| Feature | Location | Documentation |
|---------|----------|---------------|
| Authentication | `src/modules/auth/` | README.md |
| Event Management | `src/modules/events/` | README.md |
| Seat Booking | `src/modules/bookings/` | README.md, ARCHITECTURE.md |
| Ticket System | `src/modules/tickets/` | README.md |
| Transfers | `src/modules/transfers/` | README.md, ARCHITECTURE.md |
| QR Scanning | `src/modules/scan/` | README.md, ARCHITECTURE.md |
| Search | `src/modules/search/` | README.md |
| Recommendations | `src/modules/home/` | README.md |
| Notifications | `src/modules/notifications/` | README.md |
| Background Jobs | `src/jobs/` | ARCHITECTURE.md |

---

##  Configuration Files

| File | Purpose |
|------|---------|
| `.env` | Your environment variables (copy from .env.example) |
| `.env.example` | Template for environment variables |
| `package.json` | Node.js dependencies and scripts |
| `.gitignore` | Files to ignore in git |

---

## 🧪 Testing Resources

| Resource | Purpose |
|----------|---------|
| `test-complete-flow.sh` | Automated end-to-end test |
| `API_EXAMPLES.sh` | Manual API testing commands |
| Seeded test accounts | See README.md |

---

##  Documentation Reading Order

### For New Developers:
. [QUICKSTART.md](QUICKSTART.md) - Get it running
. [README.md](README.md) - Understand features
. [ARCHITECTURE.md](ARCHITECTURE.md) - Understand design
. Start coding!

### For DevOps/Deployment:
. [SETUP.md](SETUP.md) - Infrastructure setup
. [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md) - Production checklist
. Configure services (Supabase, Redis, etc.)

### For Frontend Developers:
. [API_EXAMPLES.sh](API_EXAMPLES.sh) - See API usage
. [README.md](README.md) - API documentation
. Run `./test-complete-flow.sh` - See complete flow
. Start building UI!

### For Product Managers:
. [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md) - What's built
. [ARCHITECTURE.md](ARCHITECTURE.md) - How it works
. [README.md](README.md) - Feature list

---

## 📞 Support & Troubleshooting

Common issues and solutions are in:
- [SETUP.md](SETUP.md) → Troubleshooting section
- [QUICKSTART.md](QUICKSTART.md) → Common Issues

---

##  You're All Set!

Everything you need is documented. Pick your starting point above and dive in!

**Pro Tip:** Start with [QUICKSTART.md](QUICKSTART.md) to get the server running in 5 minutes, then explore from there.

---

##  Project Stats

- **Total Files:** 70+
- **Lines of Code:** ~8,000+
- **API Endpoints:** 7
- **Database Tables:** 
- **Modules:** 9
- **Background Jobs:** 
- **Documentation Files:** 7

**Status:  Production Ready**

# 🎟 Event Ticket Booking Platform - Backend

A full-stack event ticket booking platform backend built with Node.js, Express, PostgreSQL, Redis, and MeiliSearch.

##  Features

-  JWT Authentication (User, Organizer, Admin roles)
-  Event Management with seat categories
-  Real-time seat reservation with race condition handling
-  Secure QR code generation & validation
-  Ticket transfer system (disabled h before event)
-  Personalized recommendations
-  Full-text search (MeiliSearch + PostgreSQL fallback)
-  Background jobs (seat release, ticket locking, notifications)
-  Audit logging
-  Mock payment & email services

## 📋 Prerequisites

- Node.js (v8+)
- PostgreSQL (Supabase recommended)
- Redis
- MeiliSearch (optional, has PostgreSQL fallback)

##  Installation

. **Install dependencies:**
```bash
npm install
```

. **Setup environment variables:**
```bash
cp .env.example .env
```

Edit `.env` with your credentials:
- `DATABASE_URL`: Your Supabase PostgreSQL connection string
- `REDIS_URL`: Your Redis connection URL
- `JWT_SECRET`: A secure random string
- `MEILI_URL` or `MEILI_HOST` and `MEILI_MASTER_KEY`: MeiliSearch credentials (optional but recommended)

. **Run database migrations:**
```bash
npm run migrate
```

. **Seed initial data:**
```bash
npm run seed
```

## 🏃 Running the Server

**Development mode:**
```bash
npm run dev
```

**Production mode:**
```bash
npm start
```

Server will start on `http://localhost:5000`

##  Background Jobs

Run these in separate terminals:

```bash
# Seat release job (runs every 0s)
npm run jobs:seats

# Ticket lock job (runs every 5min)
npm run jobs:tickets

# Notification sender (runs every hr)
npm run jobs:notifications
```

## 🔍 Search Engine Setup (MeiliSearch)

This project uses **MeiliSearch** for fast, typo-tolerant event search with a PostgreSQL fallback.

### 1. Run MeiliSearch

On your machine or server, start a MeiliSearch instance and note:
- The URL (e.g. `http://localhost:7700` or your hosted URL)
- The master key

Set the following variables in your `.env`:

```env
MEILI_URL=http://localhost:7700
MEILI_MASTER_KEY=your_meili_master_key
```

### 2. Create the `events` Index (Windows CMD Example)

Open **Command Prompt** and run (replace `<MEILI_URL>` and `<MASTER_KEY>`):

```cmd
curl -X POST "<MEILI_URL>/indexes" ^
  -H "Content-Type: application/json" ^
  -H "Authorization: Bearer <MASTER_KEY>" ^
  --data "{\"uid\": \"events\", \"primaryKey\": \"id\"}"
```

### 3. Configure Searchable and Filterable Attributes

Still in **Command Prompt**, configure searchable attributes:

```cmd
curl -X PUT "<MEILI_URL>/indexes/events/settings/searchable-attributes" ^
  -H "Authorization: Bearer <MASTER_KEY>" ^
  --data "[\"title\", \"description\", \"venue\", \"city\", \"category\"]"
```

And filterable attributes:

```cmd
curl -X PUT "<MEILI_URL>/indexes/events/settings/filterable-attributes" ^
  -H "Authorization: Bearer <MASTER_KEY>" ^
  --data "[\"city\", \"category\", \"status\"]"
```

> Note: Do **not** hardcode secrets in source control. Always use environment variables for sensitive keys.

### 4. Sync Existing Events into MeiliSearch

After your database is seeded, run the sync script:

```bash
node src/scripts/syncEventsToSearch.js
```

This will read all events from PostgreSQL and index them into MeiliSearch.

##  API Documentation

### Authentication
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login
- `POST /api/auth/logout` - Logout
- `GET /api/auth/me` - Get current user
- `PUT /api/auth/profile` - Update profile
- `PUT /api/auth/change-password` - Change password

### Events
- `GET /api/events` - List all events (with filters)
- `GET /api/events/:id` - Get event details
- `POST /api/events` - Create event (Organizer)
- `PUT /api/events/:id` - Update event (Organizer)
- `DELETE /api/events/:id` - Delete event (Admin)
- `GET /api/events/:id/seats` - Get seat availability
- `GET /api/events/my/organized` - My organized events

### Bookings
- `POST /api/bookings/reserve` - Reserve seats
- `POST /api/bookings/confirm` - Confirm booking after payment
- `GET /api/bookings/:id` - Get booking details
- `GET /api/bookings` - List my bookings
- `DELETE /api/bookings/:id/cancel` - Cancel booking
- `POST /api/bookings/:id/extend` - Extend reservation

### Tickets
- `GET /api/tickets` - List my tickets
- `GET /api/tickets/:id` - Get ticket details
- `GET /api/tickets/:id/qr` - Get QR code (h before event)
- `GET /api/tickets/:id/download` - Download ticket

### Transfers
- `POST /api/transfers` - Initiate transfer
- `GET /api/transfers/:id` - Get transfer details
- `POST /api/transfers/:id/accept` - Accept transfer
- `POST /api/transfers/:id/reject` - Reject transfer
- `GET /api/transfers/received/all` - Received transfers
- `GET /api/transfers/sent/all` - Sent transfers

### Scanning (Organizer)
- `POST /api/scan/validate` - Validate QR code
- `POST /api/scan/mark-used` - Mark ticket as used
- `GET /api/scan/event/:id/stats` - Scan statistics
- `GET /api/scan/event/:id/logs` - Scan audit logs

### Search
- `GET /api/search/events?q=query` - Search events
- `GET /api/search/suggestions?q=query` - Autocomplete

### Home/Recommendations
- `GET /api/home/personalized` - Personalized recommendations
- `GET /api/home/trending` - Trending events
- `GET /api/home/nearby` - Events nearby
- `GET /api/home/categories/:slug` - Events by category

### Notifications
- `GET /api/notifications` - List notifications
- `PUT /api/notifications/:id/read` - Mark as read
- `PUT /api/notifications/read-all` - Mark all as read
- `DELETE /api/notifications/:id` - Delete notification

### Utilities
- `GET /api/cities` - List cities
- `GET /api/categories` - List categories
- `GET /api/health` - Health check

## 🧪 Test Accounts (After Seeding)

- **Admin:** admin@eventbooking.com / admin
- **Organizer:** organizer@eventbooking.com / organizer
- **User:** user@eventbooking.com / user

## 🗂 Project Structure

```
src/
├── config/          # Configuration files
├── middleware/      # Express middleware
├── modules/         # Feature modules
│   ├── auth/
│   ├── events/
│   ├── bookings/
│   ├── tickets/
│   ├── transfers/
│   ├── scan/
│   ├── search/
│   ├── home/
│   └── notifications/
├── utils/           # Utility functions
├── jobs/            # Background jobs
├── database/        # Migrations & seeds
├── app.js           # Express app
└── server.js        # Server entry point
```

##  Security Features

- Bcrypt password hashing
- JWT authentication
- HTTP-only cookies
- Helmet security headers
- Input validation
- SQL injection protection
- Race condition handling with Redis locks
- Signed QR codes

##  Key Concepts

### Seat Locking Flow
. **AVAILABLE** → User selects seat
. **SOFT_LOCKED** (0s) → Redis lock during selection
. **HARD_LOCKED** (0min) → During payment
. **SOLD** → Payment confirmed

### Ticket Lifecycle
. Created after payment
. Can be transferred (until h before event)
. Locked h before event
. QR code generated
5. Scanned at entry → USED

##  Notes

- Mock payment service (returns success immediately)
- Mock email service (logs to console)
- MeiliSearch is optional (falls back to PostgreSQL)
- Background jobs should run separately in production
- Use RabbitMQ or similar for production job queues

## 🚦 Roadmap

- [ ] Real payment gateway integration (Stripe/Razorpay)
- [ ] Real email service (SendGrid/AWS SES)
- [ ] File upload for event banners
- [ ] Advanced analytics dashboard
- [ ] Refund processing
- [ ] Waiting list for sold-out events
- [ ] Social sharing features

## 📄 License

MIT

## 👨‍ Author

Built with ❤ for scalable event management
# EventaBackend

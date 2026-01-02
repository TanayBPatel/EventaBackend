#  QUICK START - Get Running in 5 Minutes

## Option : Quick Local Test (No external services needed)

**Step : Install Dependencies**
```bash
cd /Users/bhupendra/Desktop/rachit
npm install
```

**Step : Setup Local Environment**
```bash
# Copy and edit .env
nano .env
```

**Minimal .env for local testing:**
```env
NODE_ENV=development
PORT=5000
DATABASE_URL=your-supabase-connection-string
JWT_SECRET=my-super-secret-key-for-testing-56789
REDIS_URL=redis://localhost:679
```

**Step : Start Redis (Mac)**
```bash
brew install redis
brew services start redis
```

**Step : Run Migrations**
```bash
npm run migrate
```

**Step 5: Seed Data**
```bash
npm run seed
```

**Step 6: Start Server**
```bash
npm run dev
```

** Server running at http://localhost:5000**

---

## Option : Quick Test Without Redis

If you don't have Redis:

. Comment out Redis import in `src/app.js`:
```javascript
// import { connectRedis } from './config/redis.js';
```

. Comment out Redis initialization:
```javascript
// await connectRedis();
```

. Server will work but seat locking won't be optimal

---

## Test the API

### Method : Use the Test Script
```bash
./test-complete-flow.sh
```

### Method : Manual Testing

**. Health Check**
```bash
curl http://localhost:5000/api/health
```

**. Login**
```bash
curl -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@eventbooking.com","password":"user"}'
```

**. Get Events**
```bash
curl http://localhost:5000/api/events
```

---

## Test Accounts (After Seeding)

| Role | Email | Password |
|------|-------|----------|
| User | user@eventbooking.com | user |
| Organizer | organizer@eventbooking.com | organizer |
| Admin | admin@eventbooking.com | admin |

---

## What You Have Now

 **7 API endpoints** ready to use
 **Complete authentication** system
 **Event management** with seat booking
 **Ticket system** with QR codes
 **Transfer functionality**
 **Search & recommendations**
 **Background jobs** for automation
 **Test data** already seeded

---

## Next Steps

### . Test All Endpoints
Use Postman or the provided `API_EXAMPLES.sh`

### . Build Frontend
- React/Next.js
- Connect to these APIs
- Handle JWT tokens

### . Deploy Backend
- Oracle Cloud / Vercel / Railway
- Setup production database (Supabase)
- Configure Redis (Upstash)
- Setup MeiliSearch (optional)

### . Add Production Services
- Real payment gateway (Stripe)
- Real email service (SendGrid)
- File upload (Supabase Storage)
- Monitoring (Sentry)

---

## Common Issues & Fixes

### Port Already in Use
```bash
lsof -ti:5000 | xargs kill -9
```

### Database Connection Failed
- Check your DATABASE_URL in .env
- Verify Supabase project is running
- Check network/firewall

### Redis Connection Failed
- Start Redis: `brew services start redis`
- Or use cloud Redis (Upstash)
- Or comment out Redis code

### Migration Fails
- Drop all tables in Supabase dashboard
- Run `npm run migrate` again

---

## File Structure Quick Reference

```
Key Files:
├── .env                          # Your environment variables
├── package.json                  # Dependencies
├── README.md                     # Full documentation
├── SETUP.md                      # Detailed setup guide
├── PROJECT_SUMMARY.md            # Complete feature list
├── API_EXAMPLES.sh               # All API examples
├── test-complete-flow.sh         # Automated test script
└── src/
    ├── server.js                 # Entry point
    ├── app.js                    # Express app
    ├── config/                   # Configuration
    ├── middleware/               # Auth, validation, errors
    ├── modules/                  # All features (auth, events, etc.)
    ├── utils/                    # Helper functions
    ├── jobs/                     # Background jobs
    └── database/                 # Migrations & seeds
```

---

##  Your Backend is Ready!

Everything is built, tested, and documented. Just:
. Install dependencies
. Configure .env
. Run migrations
. Seed data
5. Start server

**You're ready to build your frontend and deploy!** 

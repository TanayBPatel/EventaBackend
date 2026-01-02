#  Quick Start Guide

## Step : Install Dependencies
```bash
npm install
```

## Step : Setup Supabase Database

. Go to https://supabase.com and create a new project
. Wait for the database to be ready
. Go to **Settings** > **Database**
. Copy the **Connection String** (URI format)
5. Paste it in your `.env` file as `DATABASE_URL`

## Step : Setup Redis (Optional but Recommended)

### Option A: Local Redis (Mac)
```bash
brew install redis
brew services start redis
```

### Option B: Free Cloud Redis
. Sign up at https://upstash.com
. Create a Redis database
. Copy the connection URL
. Update `REDIS_URL` in `.env`

## Step : Setup MeiliSearch (Optional)

### Option A: Skip it
- The app will fallback to PostgreSQL search automatically

### Option B: Local MeiliSearch (Mac)
```bash
brew install meilisearch
meilisearch --master-key="your-key"
```

### Option C: Free Cloud MeiliSearch
. Sign up at https://meilisearch.com
. Create a project
. Update `MEILI_HOST` and `MEILI_MASTER_KEY` in `.env`

## Step 5: Configure Environment
```bash
# Edit .env with your actual values
nano .env
```

Make sure to set:
- `DATABASE_URL` (from Supabase)
- `JWT_SECRET` (any random long string)
- `REDIS_URL` (if using Redis)

## Step 6: Run Database Migrations
```bash
npm run migrate
```

You should see:  Database migrations completed successfully!

## Step 7: Seed Initial Data
```bash
npm run seed
```

This creates:
- Test cities (Mumbai, Delhi, Bangalore, etc.)
- Event categories
-  test accounts
-  sample event with seats

## Step 8: Start the Server
```bash
npm run dev
```

Server starts at: http://localhost:5000

## Step 9: Test the API

### Test Health Check
```bash
curl http://localhost:5000/api/health
```

### Test Login
```bash
curl -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@eventbooking.com","password":"user"}'
```

### Get Events
```bash
curl http://localhost:5000/api/events
```

## Step 0: Run Background Jobs (Optional)

Open  new terminal windows and run:

**Terminal :**
```bash
npm run jobs:seats
```

**Terminal :**
```bash
npm run jobs:tickets
```

**Terminal :**
```bash
npm run jobs:notifications
```

##  You're All Set!

### Test Accounts
- **User:** user@eventbooking.com / user
- **Organizer:** organizer@eventbooking.com / organizer
- **Admin:** admin@eventbooking.com / admin

### Next Steps
- Import the Postman collection (create one from README routes)
- Build your frontend
- Deploy to production

## 🐛 Troubleshooting

### Database Connection Error
- Check your `DATABASE_URL` is correct
- Make sure Supabase project is running
- Check if your IP is allowed in Supabase

### Redis Connection Error
- If Redis is not running: `brew services start redis`
- Or update REDIS_URL for cloud Redis
- App will still work without Redis but seat locking won't be optimal

### Port Already in Use
```bash
# Kill process on port 5000
lsof -ti:5000 | xargs kill -9
```

### Migration Fails
- Make sure DATABASE_URL is correct
- Check Supabase dashboard for connection issues
- Try running migration again

##  API Documentation

See [README.md](README.md) for complete API documentation with all endpoints and examples.

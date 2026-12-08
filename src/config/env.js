import dotenv from 'dotenv';

dotenv.config();

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 5000,

  mail : {
    user: process.env.MAIL_USER,
    pass: process.env.MAIL_PASS,
    from : process.env.MAIL_FROM
  },
  
  database: {
    url: process.env.DATABASE_URL,
  },
  
  jwt: {
    secret: process.env.JWT_SECRET || 'your-secret-key',
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
  },
  
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
  
  meilisearch: {
    host: process.env.MEILI_URL || process.env.MEILI_HOST || 'http://localhost:7700',
    apiKey: process.env.MEILI_MASTER_KEY || '',
  },
  
  supabase: {
    url: process.env.SUPABASE_URL,
    anonKey: process.env.SUPABASE_ANON_KEY,
  },
  
  frontend: {
    url: process.env.FRONTEND_URL || 'http://localhost:5173',
  },
  
  booking: {
    softLockTimeout: parseInt(process.env.SOFT_LOCK_TIMEOUT, 10) || 30,
    hardLockTimeout: parseInt(process.env.HARD_LOCK_TIMEOUT, 10) || 600,
  },
  
  ticket: {
    lockHours: parseInt(process.env.TICKET_LOCK_HOURS, 10) || 24,
  },

  research: {
    // Admin-only unless explicitly opened up for a local research demo.
    publicDashboard: process.env.RESEARCH_DASHBOARD_PUBLIC === 'true',
  },
};

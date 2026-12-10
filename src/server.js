import {httpServer} from './app.js';
import { config } from './config/env.js';
import { pool } from './config/database.js';

const PORT = config.port;

// Test database connection
pool.query('SELECT NOW()', (err, res) => {
  if (err) {
    console.error('❌ Database connection failed:', err);
    process.exit(1);
  }
  console.log('✅ Database connected at:', res.rows[0].now);
});

// Start server
const server = httpServer.listen(PORT, () => {
  console.log('\n🚀 Server is running!');
  console.log(`📍 Environment: ${config.env}`);
  console.log(`📍 Port: ${PORT}`);
  console.log(`📍 URL: http://localhost:${PORT}`);
  console.log(`📍 Health: http://localhost:${PORT}/api/health`);
  console.log('\n📚 Available routes:');
  console.log('   POST   /api/auth/register');
  console.log('   POST   /api/auth/login');
  console.log('   GET    /api/auth/me');
  console.log('   GET    /api/events');
  console.log('   GET    /api/home/trending');
  console.log('   GET    /api/cities');
  console.log('   GET    /api/categories');
  console.log('\n👤 Demo accounts (after `npm run seed`):');
  console.log('   demo.admin@eventa.test, demo.organizer@eventa.test, demo.user@eventa.test');
  console.log('   Password: SEED_USER_PASSWORD at seed time (see README "Demo accounts")\n');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
    pool.end();
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('\nSIGINT signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
    pool.end();
    process.exit(0);
  });
});

import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config/env.js';
import { connectRedis } from './config/redis.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { initializeSearchIndex } from './config/meilisearch.js';

// Import routes
import authRoutes from './modules/auth/routes.js';
import eventsRoutes from './modules/events/routes.js';
import bookingsRoutes from './modules/bookings/routes.js';
import ticketsRoutes from './modules/tickets/routes.js';
import transfersRoutes from './modules/transfers/routes.js';
import scanRoutes from './modules/scan/routes.js';
import searchRoutes from './modules/search/routes.js';
import homeRoutes from './modules/home/routes.js';
import notificationsRoutes from './modules/notifications/routes.js';

const app = express();

// Security middleware
app.use(helmet());

// CORS
app.use(
  cors({
    origin: config.frontend.url,
    credentials: true,
  })
);

// Logging
if (config.env === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined'));
}

// Body parsing
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Server is healthy',
    timestamp: new Date().toISOString(),
    env: config.env,
  });
});

app.get('/api/ping', (req, res) => {
  res.json({ success: true, message: 'pong' });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use('/api/tickets', ticketsRoutes);
app.use('/api/transfers', transfersRoutes);
app.use('/api/scan', scanRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/home', homeRoutes);
app.use('/api/notifications', notificationsRoutes);

// Cities and Categories (simple routes)
app.get('/api/cities', async (req, res, next) => {
  try {
    const { pool } = await import('./config/database.js');
    const result = await pool.query(
      'SELECT * FROM cities WHERE is_active = true ORDER BY name'
    );
    res.json({
      success: true,
      data: { cities: result.rows },
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/categories', async (req, res, next) => {
  try {
    const { pool } = await import('./config/database.js');
    const result = await pool.query('SELECT * FROM categories ORDER BY name');
    res.json({
      success: true,
      data: { categories: result.rows },
    });
  } catch (error) {
    next(error);
  }
});

// 404 handler
app.use(notFound);

// Error handler
app.use(errorHandler);

// Initialize services
const initializeServices = async () => {
  try {
    // Connect to Redis
    await connectRedis();
    
    // Initialize MeiliSearch
    await initializeSearchIndex();
    
    console.log('✅ All services initialized');
  } catch (error) {
    console.error('❌ Service initialization error:', error);
  }
};

initializeServices();

export default app;

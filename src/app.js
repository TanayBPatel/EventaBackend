import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config/env.js';
import { connectRedis } from './config/redis.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { initializeSearchIndex } from './config/meilisearch.js';
import { auth } from "./config/auth.js";
import { toNodeHandler } from "better-auth/node";
import { optionalAuth } from './middleware/auth.js';
import telemetryLogger from './middleware/telemetryLogger.js';
import interactionTracker from './middleware/interactionTracker.js';

// Import routes
import authRoutes from './modules/auth/routes.js';
import eventsRoutes from './modules/events/routes.js';
import bookingsRoutes from './modules/bookings/routes.js';
import ticketsRoutes from './modules/tickets/routes.js';
import scanRoutes from './modules/scan/routes.js';
import searchRoutes from './modules/search/routes.js';
import homeRoutes from './modules/home/routes.js';
import notificationsRoutes from './modules/notifications/routes.js';
import marketplaceRoutes from './modules/marketplace/routes.js';
import walletRoutes from './modules/wallet/routes.js';
import researchRoutes from './modules/admin/researchRoutes.js';
import { sendTestEmail } from './email/controller.js';

import { setupBullBoard } from "./queue/ui/bullboard.js";
//socket
import {socketInit} from './socket/socketServer.js'
// Background jobs
import './jobs/seatReleaser.js';
import './jobs/telemetryWorker.js';
import './queue/workers/workerNotification.js';
import './queue/workers/workerEmail.js';

import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
setupBullBoard(app);
const httpServer = createServer(app);
socketInit(httpServer);

const allowedOrigins = new Set([
  config.frontend.url,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);


// Security middleware
app.use(helmet());

// CORS
//replace when frontend is ready madhrchd
// app.use(
//   cors({
//     origin: config.frontend.url,
//     credentials: true,
//   })
// );
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]
  })
);

// Logging
if (config.env === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined'));
}

// Body parsing
app.use((req, res, next) => {
  const url = req.originalUrl || "";
  if (url === '/api/bookings/webhook') {
    next(); 
  } else {
    express.json()(req, res, next);
  }
});
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// 1. Mount your CUSTOM routes FIRST
// This handles /api/auth/register and /api/auth/login using your controller
app.use('/api/auth', authRoutes);

// 2. Mount the Better Auth handler SECOND
// This handles internal things like /api/auth/get-session or /api/auth/sign-out
app.all("/api/auth/*", toNodeHandler(auth));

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
// Mount instrumented routes with optional auth + telemetry/interaction tracking
app.use((req, res, next) => {
  console.log(`[DEBUG] Request: ${req.method} ${req.url}`);
  next();
});
app.use('/api/events', optionalAuth, telemetryLogger, eventsRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use('/api/tickets', ticketsRoutes);
app.use('/api/marketplace', marketplaceRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/scan', scanRoutes);
app.use('/api/home', optionalAuth, homeRoutes);
app.use('/api/search', optionalAuth, telemetryLogger, interactionTracker, searchRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/admin/research', researchRoutes);
app.use("/send", sendTestEmail);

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

app.get('/success', (req, res) => {
  const bookingId = req.query.bookingId;
  res.status(200).send(`
    <html>
      <body style="font-family: sans-serif; text-align: center; padding: 50px;">
        <h1 style="color: #2ecc71;">Payment Successful!</h1>
        <p>Your booking ID: <strong>${bookingId}</strong></p>
        <p>Check your email for tickets.</p>
      </body>
    </html>
  `);
});

app.get('/marketplace/success', (req, res) => {
  const listingId = req.query.listingId;
  res.status(200).send(`
    <html>
      <body style="font-family: sans-serif; text-align: center; padding: 50px;">
        <h1 style="color: #2ecc71;">Marketplace Purchase Successful!</h1>
        <p>You have successfully bought the ticket for listing: <strong>${listingId}</strong></p>
        <p>The new ticket has been added to your "My Tickets" section.</p>
        <button onclick="window.location.href='${config.frontend.url}/my-tickets'">View My Tickets</button>
      </body>
    </html>
  `);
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
export {app,httpServer} ;

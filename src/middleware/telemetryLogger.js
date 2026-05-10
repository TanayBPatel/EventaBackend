import { notificationQueue } from '../queue/allQueues.js';
import crypto from 'crypto';

const hash = (v) => crypto.createHash('sha256').update(String(v || '')).digest('hex').substring(0,16);

// Non-blocking telemetry logger. Enqueues interaction events to BullMQ notificationQueue
export const telemetryLogger = (req, res, next) => {
  try {
    // require authenticated user to log meaningful telemetry
    if (!req.user) {
      return next();
    }

    const action = (req.query.action || req.body.action || 'VIEW').toUpperCase();
    const eventId = req.params.id || req.body.eventId || req.query.eventId;
    
    if (!eventId) {
      return next();
    }

    const payload = {
      userId: req.user.id,
      eventId,
      actionType: action,
      timestamp: Date.now(), // ms precision
      sessionId: req.sessionId || null,
      ipHash: hash(req.ip || req.headers['x-forwarded-for']),
      userAgentHash: hash(req.get('user-agent')),
      metadata: {
        route: req.originalUrl,
        method: req.method,
      }
    };

    // enqueue non-blocking
    notificationQueue.add('telemetry:event', payload).catch(err => {
      console.error('telemetry enqueue failed', err?.message || err);
    });

    next();
  } catch (err) {
    console.error('telemetry middleware error', err?.message || err);
    next();
  }
};

export default telemetryLogger;

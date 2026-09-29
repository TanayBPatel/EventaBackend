import { notificationQueue } from '../queue/allQueues.js';
import crypto from 'crypto';

const hash = (v) => crypto.createHash('sha256').update(String(v || '')).digest('hex').substring(0,16);

// Tracks fine-grained interactions (PAN, HOVER, CART) with ms timestamps
export const interactionTracker = (req, res, next) => {
  try {
    const userId = req.user?.id || null;
    const sessionId = req.sessionId || null;

    const supported = ['PAN','HOVER','CART','CLICK','VIEW'];
    const action = (req.body?.action || req.query?.action || '').toUpperCase();
    if (!action || !supported.includes(action)) return next();

    const eventId = req.body?.eventId || req.params?.id || req.query?.eventId;
    if (!eventId) return next();

    const payload = {
      userId,
      sessionId,
      eventId,
      actionType: action,
      timestamp: Date.now(),
      ipHash: hash(req.ip || req.headers['x-forwarded-for']),
      userAgentHash: hash(req.get('user-agent')),
      metadata: {
        route: req.originalUrl,
        method: req.method,
      }
    };

    // non-blocking enqueue
    notificationQueue.add('interaction:event', payload).catch(err => {
      console.error('interaction enqueue failed', err?.message || err);
    });

    return next();
  } catch (err) {
    console.error('interactionTracker error', err?.message || err);
    return next();
  }
};

export default interactionTracker;

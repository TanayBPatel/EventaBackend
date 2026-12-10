import { auth } from "../config/auth.js";

export const authenticate = async (req, res, next) => {
  try {
    const session = await auth.api.getSession({ headers: req.headers });
    if (!session) {
      return res.status(401).json({ success: false, message: 'Log in required' });
    }
    req.user = { ...session.user, id: session.user.id };
    // populate sessionId for telemetry
    req.sessionId = session.id || session.sessionId || null;

    // better-auth getSession may not return additionalFields (role, city, phone).
    // Fallback: fetch from DB if role is missing.
    if (!req.user.role) {
      try {
        const { pool } = await import('../config/database.js');
        const result = await pool.query('SELECT role, city, phone FROM users WHERE id = $1', [req.user.id]);
        if (result.rows.length > 0) {
          req.user.role = result.rows[0].role || 'USER';
          req.user.city = req.user.city || result.rows[0].city;
          req.user.phone = req.user.phone || result.rows[0].phone;
        } else {
          req.user.role = 'USER';
        }
      } catch (dbErr) {
        console.warn('[AUTH] DB role lookup failed, defaulting to USER:', dbErr?.message);
        req.user.role = 'USER';
      }
    }

    // No per-request success log: it leaked user emails (PII) into logs.
    next();
  } catch (error) {
    console.error('[AUTH] Session lookup failed:', error?.message);
    res.status(500).json({ success: false, message: 'Auth error' });
  }
};

export const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'No permission' });
  }
  next();
};

/**
 * Attach req.user when a valid session exists; otherwise continue anonymously.
 * Fails open: a session-store/DB error is logged and the request proceeds as
 * anonymous instead of hanging or surfacing an unhandled rejection.
 */
export const optionalAuth = async (req, res, next) => {
  try {
    const session = await auth.api.getSession({ headers: req.headers });
    if (session?.user) {
      req.user = { ...session.user, id: session.user.id };
      req.sessionId = session.id || session.sessionId || null;
    }
  } catch (error) {
    console.warn('[AUTH] optionalAuth session lookup failed; continuing as anonymous:', error?.message);
  }
  next();
};

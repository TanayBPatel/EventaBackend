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
    next();
  } catch (error) {
    res.status(500).json({ success: false, message: 'Auth error' });
  }
};

export const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'No permission' });
  }
  next();
};

export const optionalAuth = async (req, res, next) => {
  const session = await auth.api.getSession({ headers: req.headers });
  if (session) {
    req.user = { ...session.user, id: session.user.id };
    req.sessionId = session.id || session.sessionId || null;
  }
  next();
};
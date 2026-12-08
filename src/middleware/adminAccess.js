import express from 'express';
import { authenticate, authorize } from './auth.js';
import { config } from '../config/env.js';

/**
 * Guard chain for operator-only surfaces: a valid session AND the ADMIN role.
 * Anonymous requests get 401, signed-in non-admins get 403.
 */
export const requireAdmin = [authenticate, authorize('ADMIN')];

/**
 * Access gate for the research dashboard API (`/api/admin/research/*`).
 *
 * The research endpoints return per-account data (names, emails, intent
 * scores), so they are admin-only by default. For a local demo of the
 * research dashboard, set `RESEARCH_DASHBOARD_PUBLIC=true` to open them up.
 *
 * @param {object} [options]
 * @param {boolean} [options.isPublic] Skip the guards entirely.
 * @param {Array<Function>} [options.guards] Middleware run when not public.
 * @returns {express.Router}
 */
export const researchAccess = ({
  isPublic = config.research.publicDashboard,
  guards = requireAdmin,
} = {}) => {
  const gate = express.Router();

  if (isPublic) {
    console.warn(
      '[SECURITY] RESEARCH_DASHBOARD_PUBLIC=true: /api/admin/research/* is open to ' +
        'anonymous users and exposes account names and emails. Do not use this in production.'
    );
  } else {
    gate.use(guards);
  }

  return gate;
};

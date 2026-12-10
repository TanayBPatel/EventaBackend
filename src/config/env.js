import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

// ─────────────────────────────────────────────────────────────
// Pure helpers (exported for tests; no dependency on process.env)
// ─────────────────────────────────────────────────────────────

/** Minimum length for secrets accepted in production. */
export const MIN_SECRET_LENGTH = 32;

/**
 * Values that must never be used as a real secret: the old hardcoded fallback,
 * the `.env.example` placeholders, and better-auth's built-in default secret.
 */
export const PLACEHOLDER_SECRETS = new Set([
  'your-secret-key',
  'secret',
  'changeme',
  'change-me',
  'replace-with-a-long-random-string',
  'better-auth-secret-12345678901234567890',
]);

/** Origins the local Vite dev server uses; allowed only outside production. */
export const DEV_ORIGINS = Object.freeze([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

export const isPlaceholderSecret = (value) => {
  if (typeof value !== 'string') return false;
  const v = value.trim().toLowerCase();
  return PLACEHOLDER_SECRETS.has(v) || /^(replace|change)[-_ ]?(me|with)\b/.test(v);
};

/**
 * Resolve a signing secret.
 *
 * - production: the value must be set, not a known placeholder, and at least
 *   MIN_SECRET_LENGTH characters; otherwise throw so the process fails fast.
 * - anything else: use the value if it is set and not a placeholder; otherwise
 *   generate a random per-process secret and warn (tokens/sessions signed with
 *   it stop validating when the process restarts).
 *
 * @param {string} name   env var name, used in messages
 * @param {string|undefined} value
 * @param {string} env    NODE_ENV value ('production', 'development', ...)
 * @param {{ warn?: (msg: string) => void }} [opts]
 * @returns {string}
 */
export const resolveSecret = (name, value, env, { warn = console.warn } = {}) => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  const missing = trimmed === '';
  const placeholder = !missing && isPlaceholderSecret(trimmed);

  if (env === 'production') {
    if (missing) {
      throw new Error(
        `[config] ${name} is required when NODE_ENV=production. ` +
          'Generate one with `openssl rand -base64 48` and set it in the environment.'
      );
    }
    if (placeholder) {
      throw new Error(
        `[config] ${name} is set to a known placeholder value. ` +
          'Set a long random secret (e.g. `openssl rand -base64 48`) before running in production.'
      );
    }
    if (trimmed.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `[config] ${name} must be at least ${MIN_SECRET_LENGTH} characters in production.`
      );
    }
    return trimmed;
  }

  if (missing || placeholder) {
    warn(
      `[config] ${name} is ${missing ? 'not set' : 'a placeholder'}; using a random ` +
        'per-process secret for this dev run. Sessions/tokens will not survive a restart. ' +
        'Set it in .env to keep them stable. This is refused when NODE_ENV=production.'
    );
    return crypto.randomBytes(48).toString('base64');
  }
  return trimmed;
};

/**
 * Normalise a single origin string to `scheme://host[:port]`.
 * Throws on anything that is not an absolute http(s) origin (including `*`).
 */
export const normalizeOrigin = (raw) => {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`[config] Invalid origin "${raw}": expected e.g. https://app.example.com`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`[config] Invalid origin "${raw}": only http(s) origins are allowed`);
  }
  return url.origin;
};

/** Parse a comma-separated origin list ("a, b,,c/") into normalised origins. */
export const parseOrigins = (value) => {
  if (!value || typeof value !== 'string') return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(normalizeOrigin);
};

/**
 * Build the single allow-list shared by Express CORS, better-auth
 * trustedOrigins, and Socket.io CORS.
 *
 * @param {{ frontendUrl?: string, trustedOrigins?: string, env?: string }} input
 * @returns {string[]} de-duplicated origins
 */
export const resolveAllowedOrigins = ({ frontendUrl, trustedOrigins, env } = {}) => {
  const origins = [...parseOrigins(frontendUrl), ...parseOrigins(trustedOrigins)];
  if (env !== 'production') origins.push(...DEV_ORIGINS);
  return [...new Set(origins)];
};

const SAME_SITE_VALUES = new Set(['lax', 'strict', 'none']);

/**
 * Resolve session cookie attributes.
 *
 * - secure: COOKIE_SECURE ('true'/'false') if set, else true in production.
 * - sameSite: COOKIE_SAME_SITE (lax|strict|none), default 'lax'. Cross-site
 *   deployments (frontend and API on different sites) need 'none' + secure.
 */
export const resolveCookieOptions = (
  { secure, sameSite, env } = {},
  { warn = console.warn } = {}
) => {
  const isProd = env === 'production';

  let resolvedSecure = isProd;
  if (secure !== undefined && secure !== '') {
    const s = String(secure).trim().toLowerCase();
    if (s !== 'true' && s !== 'false') {
      throw new Error(`[config] COOKIE_SECURE must be "true" or "false" (got "${secure}")`);
    }
    resolvedSecure = s === 'true';
  }

  const resolvedSameSite = (sameSite === undefined || sameSite === '')
    ? 'lax'
    : String(sameSite).trim().toLowerCase();
  if (!SAME_SITE_VALUES.has(resolvedSameSite)) {
    throw new Error(`[config] COOKIE_SAME_SITE must be lax, strict or none (got "${sameSite}")`);
  }

  if (resolvedSameSite === 'none' && !resolvedSecure) {
    const msg = '[config] COOKIE_SAME_SITE=none requires secure cookies; browsers will drop them.';
    if (isProd) throw new Error(`${msg} Set COOKIE_SECURE=true.`);
    warn(msg);
  }
  if (isProd && !resolvedSecure) {
    warn('[config] COOKIE_SECURE=false in production: session cookies will be sent over plain HTTP.');
  }

  return { secure: resolvedSecure, sameSite: resolvedSameSite };
};

// ─────────────────────────────────────────────────────────────
// Runtime config (validated once at import; fails fast in production)
// ─────────────────────────────────────────────────────────────

const nodeEnv = process.env.NODE_ENV || 'development';
const port = parseInt(process.env.PORT, 10) || 5000;
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
const betterAuthUrl = (process.env.BETTER_AUTH_URL || `http://localhost:${port}`).replace(/\/+$/, '');
normalizeOrigin(betterAuthUrl); // validate: must be an absolute http(s) URL

if (nodeEnv === 'production' && !process.env.BETTER_AUTH_URL) {
  console.warn(
    `[config] BETTER_AUTH_URL is not set; defaulting to ${betterAuthUrl}. ` +
      'Set it to the public URL of this API in production.'
  );
}

export const config = {
  env: nodeEnv,
  port,

  mail : {
    user: process.env.MAIL_USER,
    pass: process.env.MAIL_PASS,
    from : process.env.MAIL_FROM
  },

  database: {
    url: process.env.DATABASE_URL,
  },

  betterAuth: {
    secret: resolveSecret('BETTER_AUTH_SECRET', process.env.BETTER_AUTH_SECRET, nodeEnv),
    baseURL: betterAuthUrl,
  },

  cookies: resolveCookieOptions({
    secure: process.env.COOKIE_SECURE,
    sameSite: process.env.COOKIE_SAME_SITE,
    env: nodeEnv,
  }),

  cors: {
    // Single allow-list for Express CORS, better-auth trustedOrigins and Socket.io.
    origins: resolveAllowedOrigins({
      frontendUrl,
      trustedOrigins: process.env.TRUSTED_ORIGINS,
      env: nodeEnv,
    }),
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
    url: frontendUrl,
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

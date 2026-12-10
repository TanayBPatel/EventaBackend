/**
 * Config hardening: secret resolution (fail fast in production, random dev
 * fallback), the shared CORS / better-auth / Socket.io origin list, and
 * session cookie flags. Exercises the pure helpers in src/config/env.js, so
 * no PostgreSQL, Redis, or process.env juggling is needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEV_ORIGINS,
  MIN_SECRET_LENGTH,
  isPlaceholderSecret,
  parseOrigins,
  resolveAllowedOrigins,
  resolveCookieOptions,
  resolveSecret,
} from '../src/config/env.js';

const STRONG = 'k'.repeat(MIN_SECRET_LENGTH) + 'Zx9';
const silent = { warn: () => {} };

// ── resolveSecret ────────────────────────────────────────────

test('production: missing secret fails fast with a clear error', () => {
  for (const value of [undefined, '', '   ']) {
    assert.throws(
      () => resolveSecret('BETTER_AUTH_SECRET', value, 'production', silent),
      /BETTER_AUTH_SECRET is required when NODE_ENV=production/
    );
  }
});

test('production: known placeholders are rejected', () => {
  for (const value of [
    'your-secret-key',
    'replace-with-a-long-random-string',
    'better-auth-secret-12345678901234567890',
    'changeme',
    'CHANGE-ME',
  ]) {
    assert.throws(
      () => resolveSecret('BETTER_AUTH_SECRET', value, 'production', silent),
      /BETTER_AUTH_SECRET is set to a known placeholder/,
      `"${value}" should be rejected`
    );
  }
});

test('production: short secrets are rejected', () => {
  assert.throws(
    () => resolveSecret('BETTER_AUTH_SECRET', 'a'.repeat(MIN_SECRET_LENGTH - 1), 'production', silent),
    /at least 32 characters/
  );
});

test('production: a strong secret is returned unchanged (trimmed)', () => {
  assert.equal(resolveSecret('BETTER_AUTH_SECRET', `  ${STRONG}\n`, 'production', silent), STRONG);
});

test('development: missing or placeholder secret -> random per-call value + warning', () => {
  for (const value of [undefined, '', 'your-secret-key']) {
    const warnings = [];
    const a = resolveSecret('BETTER_AUTH_SECRET', value, 'development', { warn: (m) => warnings.push(m) });
    const b = resolveSecret('BETTER_AUTH_SECRET', value, 'development', silent);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /BETTER_AUTH_SECRET/);
    assert.ok(a.length >= MIN_SECRET_LENGTH, 'random secret should be long');
    assert.notEqual(a, b, 'each process gets a fresh random secret');
    assert.ok(!isPlaceholderSecret(a));
  }
});

test('development / test: a configured secret is used as-is without warning', () => {
  for (const env of ['development', 'test', undefined]) {
    const warnings = [];
    assert.equal(resolveSecret('X', 'dev-only-value', env, { warn: (m) => warnings.push(m) }), 'dev-only-value');
    assert.equal(warnings.length, 0);
  }
});

test('the effective session secret is never a placeholder', async () => {
  const { config } = await import('../src/config/env.js');
  assert.equal(config.jwt, undefined, 'unused JWT config was removed');
  assert.ok(!isPlaceholderSecret(config.betterAuth.secret));
});

// ── origins ─────────────────────────────────────────────────

test('parseOrigins trims, drops empties, normalises trailing slashes', () => {
  assert.deepEqual(
    parseOrigins(' https://a.example.com/ ,,http://localhost:3000 , https://b.example.com:8443'),
    ['https://a.example.com', 'http://localhost:3000', 'https://b.example.com:8443']
  );
  assert.deepEqual(parseOrigins(''), []);
  assert.deepEqual(parseOrigins(undefined), []);
});

test('parseOrigins rejects wildcards and non-http origins', () => {
  assert.throws(() => parseOrigins('*'), /Invalid origin/);
  assert.throws(() => parseOrigins('example.com'), /Invalid origin/);
  assert.throws(() => parseOrigins('ftp://example.com'), /only http\(s\)/);
});

test('resolveAllowedOrigins: production = FRONTEND_URL + TRUSTED_ORIGINS only', () => {
  const origins = resolveAllowedOrigins({
    frontendUrl: 'https://app.example.com',
    trustedOrigins: 'https://admin.example.com, https://app.example.com/',
    env: 'production',
  });
  assert.deepEqual(origins, ['https://app.example.com', 'https://admin.example.com']);
  for (const dev of DEV_ORIGINS) assert.ok(!origins.includes(dev));
});

test('resolveAllowedOrigins: dev adds localhost:5173 / 127.0.0.1:5173 without duplicates', () => {
  const origins = resolveAllowedOrigins({
    frontendUrl: 'http://localhost:5173',
    trustedOrigins: '',
    env: 'development',
  });
  assert.deepEqual(origins, ['http://localhost:5173', 'http://127.0.0.1:5173']);
});

// ── cookies ─────────────────────────────────────────────────

test('cookies: secure by default in production, not in development; sameSite defaults to lax', () => {
  assert.deepEqual(resolveCookieOptions({ env: 'production' }, silent), { secure: true, sameSite: 'lax' });
  assert.deepEqual(resolveCookieOptions({ env: 'development' }, silent), { secure: false, sameSite: 'lax' });
  assert.deepEqual(resolveCookieOptions({ env: 'development', secure: '' , sameSite: '' }, silent), { secure: false, sameSite: 'lax' });
});

test('cookies: COOKIE_SECURE / COOKIE_SAME_SITE overrides', () => {
  assert.deepEqual(
    resolveCookieOptions({ env: 'development', secure: 'true', sameSite: 'None' }, silent),
    { secure: true, sameSite: 'none' }
  );
  assert.equal(resolveCookieOptions({ env: 'production', secure: 'false' }, silent).secure, false);
  assert.throws(() => resolveCookieOptions({ env: 'development', secure: 'yes' }, silent), /COOKIE_SECURE/);
  assert.throws(() => resolveCookieOptions({ env: 'development', sameSite: 'loose' }, silent), /COOKIE_SAME_SITE/);
});

test('cookies: sameSite=none without secure fails in production, warns in development', () => {
  assert.throws(
    () => resolveCookieOptions({ env: 'production', secure: 'false', sameSite: 'none' }, silent),
    /requires secure cookies/
  );
  const warnings = [];
  resolveCookieOptions({ env: 'development', sameSite: 'none' }, { warn: (m) => warnings.push(m) });
  assert.equal(warnings.length, 1);
});

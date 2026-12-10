/**
 * Access control for operator-only surfaces:
 *   - /api/admin/research/*  (account names, emails, intent scores)
 *   - /admin/queues          (Bull Board: view, retry and delete jobs)
 *
 * Runs without PostgreSQL or Redis: anonymous requests are rejected by
 * better-auth before any database lookup.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { authorize } from '../src/middleware/auth.js';
import { requireAdmin, researchAccess } from '../src/middleware/adminAccess.js';

/** Mount `middleware` in front of a 200 handler and issue one request. */
async function request(middleware, { headers = {} } = {}) {
  const app = express();
  app.use('/protected', middleware, (req, res) => res.json({ reached: true }));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/protected`, { headers });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const withUser = (role) => (req, res, next) => {
  req.user = { id: 'u1', email: 'u1@example.test', role };
  next();
};

test('requireAdmin rejects anonymous requests with 401', async () => {
  const { status, body } = await request(requireAdmin);
  assert.equal(status, 401);
  assert.equal(body.success, false);
  assert.notEqual(body.reached, true);
});

test('requireAdmin rejects a forged session cookie with 401', async () => {
  // Unsigned session tokens are rejected by better-auth's signature check.
  const { status, body } = await request(requireAdmin, {
    headers: { cookie: 'better-auth.session_token=not-a-real-session' },
  });
  assert.equal(status, 401);
  assert.notEqual(body.reached, true);
});

test('authorize("ADMIN") forbids non-admin users with 403', async () => {
  for (const role of ['USER', 'ORGANIZER', undefined]) {
    const { status, body } = await request([withUser(role), authorize('ADMIN')]);
    assert.equal(status, 403, `role ${role} should be forbidden`);
    assert.notEqual(body.reached, true);
  }
});

test('authorize("ADMIN") lets admins through', async () => {
  const { status, body } = await request([withUser('ADMIN'), authorize('ADMIN')]);
  assert.equal(status, 200);
  assert.equal(body.reached, true);
});

test('research gate is admin-only by default', async () => {
  const { status } = await request(researchAccess({ isPublic: false }));
  assert.equal(status, 401);
});

test('research gate runs the supplied guards when not public', async () => {
  const admin = await request(
    researchAccess({ isPublic: false, guards: [withUser('ADMIN'), authorize('ADMIN')] })
  );
  assert.equal(admin.status, 200);

  const user = await request(
    researchAccess({ isPublic: false, guards: [withUser('USER'), authorize('ADMIN')] })
  );
  assert.equal(user.status, 403);
});

test('research gate can be opened explicitly for a local demo', async () => {
  const { status, body } = await request(researchAccess({ isPublic: true }));
  assert.equal(status, 200);
  assert.equal(body.reached, true);
});

test('research dashboard is only public when RESEARCH_DASHBOARD_PUBLIC is exactly "true"', async () => {
  const { config } = await import('../src/config/env.js');
  assert.equal(
    config.research.publicDashboard,
    process.env.RESEARCH_DASHBOARD_PUBLIC === 'true'
  );
});

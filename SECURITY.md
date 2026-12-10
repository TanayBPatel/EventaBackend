# Security Policy

## Reporting a vulnerability

Please **do not open a public GitHub issue** for security problems.

Report privately to the maintainers via GitHub Security Advisories:
<https://github.com/TanayBPatel/EventaBackend/security/advisories/new>

Include:

- A description of the issue and its impact.
- Steps to reproduce (or a proof of concept).
- Affected version / commit.
- Any suggested mitigation.

We aim to acknowledge reports within **72 hours** and to provide a remediation
timeline after triage. Please give us a reasonable window before public
disclosure.

---

## Scope

In scope:

- Authentication, session handling, and RBAC bypasses.
- SQL injection, XSS, SSRF, and unsafe deserialization.
- Double-booking or lock-bypass conditions.
- Ticket forgery, QR replay, or offline TOTP weaknesses.
- Payment webhook signature or idempotency flaws.
- Telemetry data exposure (raw IPs, secrets, PII).
- Dependency vulnerabilities with a plausible exploit path.

Out of scope:

- Findings that require a compromised host or database.
- Denial of service from unrealistic traffic without a specific amplification.
- Missing security headers on local development URLs.
- Self-XSS or issues only reproducible with a modified client.

---

## Security model (summary)

| Layer | Control |
| :--- | :--- |
| Transport | HTTPS in production; CORS allow-list |
| Auth | better-auth sessions; bcrypt password hashing |
| Authorization | USER / ORGANIZER / ADMIN roles and ownership checks |
| Input | `express-validator`, parameterized SQL, bounded request bodies |
| Concurrency | Adaptive locks, `FOR UPDATE NOWAIT`, transactional writes |
| Tickets | Signed payloads + 15s TOTP rotation; single-use state |
| Payments | Signed Polar webhooks + idempotent confirmation |
| Telemetry | Hashed IP / user-agent identifiers; no raw secrets stored |
| Detection | Labels are isolated from detection; used only for evaluation |

---

## Secrets

- Never commit `.env` files, tokens, cookies, or connection strings.
- Use `.env.example` as the only checked-in template.
- Rotate `BETTER_AUTH_SECRET`, `MEILI_MASTER_KEY`, `POLAR_*`, and
  database credentials if they are ever exposed. Rotating `BETTER_AUTH_SECRET`
  signs everyone out.
- CI runs with no production credentials.

---

## Deploying (production configuration)

Set `NODE_ENV=production`. The server then fails fast at startup unless:

- `BETTER_AUTH_SECRET` is set to a random value of at least
  32 characters (e.g. `openssl rand -base64 48`). Placeholders such as the
  values in `.env.example` are rejected. Outside production a missing secret is
  replaced by a random per-process value with a warning; never rely on that.
- `COOKIE_SAME_SITE=none` is only accepted together with secure cookies.

Also:

- **Origins.** Set `FRONTEND_URL` (and `TRUSTED_ORIGINS` for any additional
  browser origins). This one list drives Express CORS, better-auth
  `trustedOrigins`, and Socket.io. The `localhost:5173` dev origins are not
  allowed in production.
- **Base URL.** Set `BETTER_AUTH_URL` to the public HTTPS URL of the API.
- **Cookies.** Session cookies are `Secure` (with the `__Secure-` prefix) and
  `HttpOnly` in production. Serve the API over HTTPS. Keep `COOKIE_SAME_SITE=lax`
  when the frontend and API share a site; use `none` only for a cross-site
  deployment. Do not set `COOKIE_SECURE=false` in production.
- **Research dashboard.** Leave `RESEARCH_DASHBOARD_PUBLIC` unset or `false`.
  `true` exposes account names and emails via `/api/admin/research/*` to anyone.

---

## Dependency hygiene

```bash
npm audit
npm audit fix
```

Run before releases. Review transitive changes; do not blindly apply major bumps
to auth, payment, or database drivers without tests.

---

## Researcher note

If you are evaluating Eventa, please do not run integration scripts against a
shared or production database. Use the seeded local environment described in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

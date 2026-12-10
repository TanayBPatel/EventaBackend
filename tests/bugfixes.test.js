/**
 * Regression tests for bugs surfaced by the lint pass (no DB/Redis needed).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { computeReminderDelay, REMINDER_LEAD_MS } from '../src/utils/reminders.js';
import { buildWalletEmail } from '../src/utils/emailService.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

// ── event reminders: 24h before start, not a hardcoded 1 minute ────────────

test('reminder fires 24 hours before the event starts', () => {
  const start = new Date(NOW + 72 * HOUR);
  assert.equal(computeReminderDelay(start, NOW), 48 * HOUR);
  assert.equal(REMINDER_LEAD_MS, 24 * HOUR);
});

test('reminder delay accepts DB timestamp strings and epoch ms', () => {
  const start = NOW + 30 * HOUR;
  assert.equal(computeReminderDelay(new Date(start).toISOString(), NOW), 6 * HOUR);
  assert.equal(computeReminderDelay(start, NOW), 6 * HOUR);
});

test('no reminder when the event starts within 24 hours or already started', () => {
  assert.equal(computeReminderDelay(new Date(NOW + 23 * HOUR), NOW), null);
  assert.equal(computeReminderDelay(new Date(NOW + 24 * HOUR), NOW), null);
  assert.equal(computeReminderDelay(new Date(NOW - HOUR), NOW), null);
});

test('no reminder for a missing or invalid start time (was the startTime/start_time mix-up)', () => {
  for (const value of [undefined, null, '', 'not a date', NaN]) {
    assert.equal(computeReminderDelay(value, NOW), null, `value ${String(value)}`);
  }
});

// ── wallet email: says whether money was credited or debited ────────────────

test('credit email says "credited to" in subject and body', () => {
  const { subject, html } = buildWalletEmail({ type: 'CREDIT', amount: 45, reason: 'Ticket sale' });
  assert.equal(subject, '$45 credited to your Eventa wallet');
  assert.match(html, /credited to your Eventa wallet/);
  assert.match(html, /Reason: Ticket sale/);
  assert.match(html, /Type: Credit/);
  assert.doesNotMatch(html, /debited/);
});

test('debit email says "debited from" in subject and body', () => {
  const { subject, html } = buildWalletEmail({ type: 'DEBIT', amount: 20, reason: 'Ticket purchase' });
  assert.equal(subject, '$20 debited from your Eventa wallet');
  assert.match(html, /debited from your Eventa wallet/);
  assert.match(html, /Type: Debit/);
  assert.doesNotMatch(html, /credited/);
});

test('an explicit message is kept and user-supplied text is HTML-escaped', () => {
  const { html } = buildWalletEmail({
    type: 'CREDIT',
    amount: 5,
    message: 'Refund for <script>alert(1)</script>',
  });
  assert.match(html, /Refund for &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

/**
 * @tanaybpatel/totp-qr
 *
 * Time-sliced, offline-verifiable ticket codes (RFC 6238 TOTP profile).
 *
 * Why this exists
 * ---------------
 * Static QR payloads become screenshot-replayable the moment they are issued.
 * Eventa rotates a short-lived 6-digit code every 15 seconds so that a leaked
 * screenshot is worthless within one window, while still allowing venue scanners
 * to validate a ticket **without any network call**.
 *
 * The module is intentionally dependency-free (Node's `crypto` only) so it can
 * be reused by mobile scanners, edge functions, or other ticketing platforms.
 *
 * @module @tanaybpatel/totp-qr
 */

import crypto from 'node:crypto';

/**
 * Rotation period in seconds. 15s is a deliberate trade-off: short enough to
 * make replay impractical, long enough to tolerate manual transcription and
 * typical device clock drift.
 */
export const TOTP_STEP_SECONDS = 15;

/**
 * Number of previous windows accepted to absorb scanner clock skew.
 * A value of 1 means the current window and the immediately preceding window.
 */
export const TOTP_SKEW_WINDOWS = 1;

/**
 * Generate the per-ticket shared secret.
 *
 * The secret is stored server-side (and embedded in the ticket's signed
 * payload at issuance). 16 random bytes = 128 bits of entropy, hex-encoded to
 * 32 characters for compact storage.
 *
 * @returns {string} 32-character lowercase hex seed.
 */
export const generateSharedSecretSeed = () => {
  return crypto.randomBytes(16).toString('hex');
};

/**
 * Compute an HOTP value for an explicit counter (RFC 4226 dynamic truncation).
 *
 * @param {string} sharedSecretSeed - 32-character hex seed.
 * @param {number|bigint} counter - Moving factor (time step).
 * @returns {string} Zero-padded 6-digit code.
 */
const generateForCounter = (sharedSecretSeed, counter) => {
  const key = Buffer.from(sharedSecretSeed, 'hex');
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(BigInt(counter), 0);

  const hash = crypto.createHmac('sha1', key).update(buffer).digest();
  const offset = hash[hash.length - 1] & 0x0f;

  const code = (
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff)
  ) % 1000000;

  return String(code).padStart(6, '0');
};

/**
 * Generate the code for the current time window.
 *
 * Why: callers need both the code and a countdown so the UI can show the next
 * rotation. Returning `timeCounter` also lets a scanner persist exactly which
 * window was consumed (replay protection).
 *
 * @param {string} sharedSecretSeed - 32-character hex seed.
 * @param {number} [timestampMs=Date.now()] - Injectable clock for deterministic tests.
 * @returns {{ totp: string, timeCounter: number, nextRotationIn: number }}
 */
export const generateTOTP = (sharedSecretSeed, timestampMs = Date.now()) => {
  const unixSeconds = Math.floor(timestampMs / 1000);
  const counter = Math.floor(unixSeconds / TOTP_STEP_SECONDS);

  return {
    totp: generateForCounter(sharedSecretSeed, counter),
    timeCounter: counter,
    nextRotationIn: TOTP_STEP_SECONDS - (unixSeconds % TOTP_STEP_SECONDS),
  };
};

/**
 * Verify a code offline.
 *
 * Why: venue connectivity is unreliable. Verification must be a pure function
 * of (seed, code, clock) with no database round-trip. We accept the current
 * window plus one previous window so a scanner whose clock is a few seconds
 * behind does not reject a legitimate attendee.
 *
 * @param {string} sharedSecretSeed - 32-character hex seed.
 * @param {string} providedCode - Code scanned from the attendee's ticket.
 * @param {number} [timestampMs=Date.now()] - Injectable clock for deterministic tests.
 * @returns {{ valid: boolean, windowOffset: number|null }} `windowOffset` is 0
 *   for the current window, -1 for the accepted previous window, or null.
 */
export const verifyTOTP = (sharedSecretSeed, providedCode, timestampMs = Date.now()) => {
  const unixSeconds = Math.floor(timestampMs / 1000);
  const counter = Math.floor(unixSeconds / TOTP_STEP_SECONDS);

  const currentCode = generateForCounter(sharedSecretSeed, counter);
  if (currentCode === providedCode) {
    return { valid: true, windowOffset: 0 };
  }

  for (let offset = 1; offset <= TOTP_SKEW_WINDOWS; offset++) {
    const previousCode = generateForCounter(sharedSecretSeed, counter - offset);
    if (previousCode === providedCode) {
      return { valid: true, windowOffset: -offset };
    }
  }

  return { valid: false, windowOffset: null };
};

export default {
  TOTP_STEP_SECONDS,
  TOTP_SKEW_WINDOWS,
  generateSharedSecretSeed,
  generateTOTP,
  verifyTOTP,
};

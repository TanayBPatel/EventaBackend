import crypto from 'node:crypto';

const TOTP_STEP_SECONDS = 15;

export const generateSharedSecretSeed = () => {
  // 32 hex chars = 16 bytes of entropy.
  return crypto.randomBytes(16).toString('hex');
};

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

export const generateTOTP = (sharedSecretSeed, timestampMs = Date.now()) => {
  const unixSeconds = Math.floor(timestampMs / 1000);
  const counter = Math.floor(unixSeconds / TOTP_STEP_SECONDS);

  return {
    totp: generateForCounter(sharedSecretSeed, counter),
    timeCounter: counter,
    nextRotationIn: TOTP_STEP_SECONDS - (unixSeconds % TOTP_STEP_SECONDS),
  };
};

export const verifyTOTP = (sharedSecretSeed, providedCode, timestampMs = Date.now()) => {
  const unixSeconds = Math.floor(timestampMs / 1000);
  const counter = Math.floor(unixSeconds / TOTP_STEP_SECONDS);

  const currentCode = generateForCounter(sharedSecretSeed, counter);
  if (currentCode === providedCode) {
    return { valid: true, windowOffset: 0 };
  }

  // Offline validation allows one previous 15-second window for clock skew.
  const previousCode = generateForCounter(sharedSecretSeed, counter - 1);
  if (previousCode === providedCode) {
    return { valid: true, windowOffset: -1 };
  }

  return { valid: false, windowOffset: null };
};

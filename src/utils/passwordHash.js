import bcrypt from 'bcrypt';
import { hashPassword as scryptHash, verifyPassword as scryptVerify } from 'better-auth/crypto';

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$/;

/** True for bcrypt hashes ($2a$ / $2b$ / $2y$). */
export const isBcryptHash = (hash) => typeof hash === 'string' && BCRYPT_HASH.test(hash);

/**
 * New passwords use better-auth's default scrypt format (`salt:key`), which is
 * what accounts created through better-auth sign-up already have.
 */
export const hashPassword = (password) => scryptHash(password);

/**
 * Verifies both formats found in Eventa databases:
 * - scrypt `salt:key` (better-auth sign-up)
 * - bcrypt (seed scripts and the legacy /api/auth/register path)
 *
 * Unknown formats fail closed (return false) instead of throwing a 500.
 */
export const verifyPassword = async ({ hash, password }) => {
  if (typeof hash !== 'string' || typeof password !== 'string') return false;
  if (isBcryptHash(hash)) return bcrypt.compare(password, hash);
  if (!hash.includes(':')) return false;
  return scryptVerify({ hash, password });
};

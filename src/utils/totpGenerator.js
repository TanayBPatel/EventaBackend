/**
 * Backwards-compatible facade for the extracted TOTP module.
 *
 * The canonical implementation lives in `lib/totp-qr` (@tanaybpatel/totp-qr) so it
 * can be versioned and published independently. Existing imports inside the
 * application keep working through this re-export.
 */
export {
  TOTP_STEP_SECONDS,
  TOTP_SKEW_WINDOWS,
  generateSharedSecretSeed,
  generateTOTP,
  verifyTOTP,
} from '../../lib/totp-qr/index.js';

export { default } from '../../lib/totp-qr/index.js';

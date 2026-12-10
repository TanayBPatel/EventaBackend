// Shared demo-account definitions for the seed scripts (masterSeed.js and
// seedResearchData.js). These are local-development accounts only, on the
// reserved .test TLD, so they can never belong to a real person.

export const DEFAULT_SEED_PASSWORD = 'eventa-demo-password';
const MIN_PASSWORD_LENGTH = 8; // better-auth minimum

export const DEMO_ACCOUNTS = {
  user: { email: 'demo.user@eventa.test', name: 'Demo User', role: 'USER' },
  organizer: { email: 'demo.organizer@eventa.test', name: 'Demo Organizer', role: 'ORGANIZER' },
  admin: { email: 'demo.admin@eventa.test', name: 'Demo Admin', role: 'ADMIN' },
};

/**
 * Resolve the seed password. Read lazily so callers can load dotenv first.
 * @returns {{ password: string, isDefault: boolean }}
 */
export function getSeedPassword() {
  const fromEnv = process.env.SEED_USER_PASSWORD;
  const password = fromEnv || DEFAULT_SEED_PASSWORD;
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`SEED_USER_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters (better-auth minimum).`);
  }
  return { password, isDefault: !fromEnv };
}

/**
 * Print which demo credentials were created. The password itself is only
 * printed when it is the built-in default (never echo a custom secret).
 */
export function printSeedCredentials(accounts, { isDefault }) {
  console.log('Demo accounts:');
  for (const a of accounts) console.log(`  ${a.role.padEnd(9)} ${a.email}`);
  console.log(isDefault
    ? `  Password: ${DEFAULT_SEED_PASSWORD} (default; set SEED_USER_PASSWORD to override)`
    : '  Password: value of SEED_USER_PASSWORD');
}

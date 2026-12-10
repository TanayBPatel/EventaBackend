/**
 * Apply the idempotent baseline schema (src/database/schema.sql) to
 * DATABASE_URL. Run this before `node src/database/migrate.js` on a fresh
 * database. The Docker Compose stack does this automatically on first start,
 * so locally you only need it for a database you created some other way.
 *
 *   node scripts/ci/apply-schema.js
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const schemaPath = fileURLToPath(new URL('../../src/database/schema.sql', import.meta.url));

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

try {
  const sql = await readFile(schemaPath, 'utf8');
  await client.connect();
  // No bind parameters, so pg uses the simple query protocol and runs the
  // whole multi-statement file (including the $$-quoted function body).
  await client.query(sql);
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`
  );
  console.log(`Schema applied from ${schemaPath} (${rows[0].n} tables in public schema)`);
} catch (err) {
  console.error('Failed to apply schema:', err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

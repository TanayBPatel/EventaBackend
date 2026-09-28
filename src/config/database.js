import pg from 'pg';
import { config } from './env.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.database.url,
  ssl: config.env === 'production' ? { rejectUnauthorized: false } : false,
});

// Self-healing connection flag
pool.on('connect', () => {
  if (!_dbAvailable) {
    console.log('✅ Database connection restored — clearing 503 state');
  }
  _dbAvailable = true;
  console.log('✅ Database connected successfully');
});

let _dbAvailable = true;
pool.on('error', (err) => {
  console.error('❌ Unexpected database error:', err?.message || err);
  // Mark DB as unavailable but do not crash process — allow app to continue in degraded/offline mode
  _dbAvailable = false;
});

export const isDbAvailable = () => _dbAvailable;

// Query helper with logging
export const query = async (text, params) => {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    console.log('Executed query', { text, duration, rows: res.rowCount });
    return res;
  } catch (error) {
    console.error('Query error:', { text, error: error.message });
    throw error;
  }
};

// Transaction helper
export const transaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export default pool;

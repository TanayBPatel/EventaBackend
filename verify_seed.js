import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function verify() {
  const tables = ['users', 'events', 'seats', 'bookings', 'tickets'];
  for (const table of tables) {
    const res = await pool.query(`SELECT COUNT(*) as count FROM ${table}`);
    console.log(`${table}: ${res.rows[0].count}`);
  }
  pool.end();
}

verify();

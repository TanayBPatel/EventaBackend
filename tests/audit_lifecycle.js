import { pool } from '../src/config/database.js';

async function checkLifecycle() {
  const cols = await pool.query(
    "SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'events'"
  );
  console.log('Date columns:', cols.rows.filter(r => r.column_name.includes('date') || r.column_name.includes('at')));
  
  const ticketsCols = await pool.query(
    "SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'tickets'"
  );
  console.log('Ticket columns:', ticketsCols.rows.filter(r => r.column_name.includes('date') || r.column_name.includes('at') || r.column_name.includes('status') || r.column_name.includes('lock')));
  
  const nowRes = await pool.query("SELECT NOW() as db_now, timezone('UTC', NOW()) as utc_now");
  console.log('DB Now:', nowRes.rows[0], 'Node Now:', new Date().toISOString());
  
  process.exit(0);
}

checkLifecycle().catch(err => {
  console.error(err);
  process.exit(1);
});

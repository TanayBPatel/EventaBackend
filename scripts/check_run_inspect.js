import { pool } from '../src/config/database.js';

async function check() {
  const runId = '726a2ac2-9cf9-4ab6-97ce-be8242731a1f';
  console.log('=== P2_ALARMS ===');
  const alarms = await pool.query('SELECT * FROM p2_alarms WHERE run_id = $1', [runId]);
  console.log('Alarms count:', alarms.rows.length);
  alarms.rows.forEach(r => console.log(JSON.stringify(r)));

  console.log('\n=== P2_OUTCOMES ===');
  const outcomes = await pool.query('SELECT * FROM p2_outcomes WHERE run_id = $1', [runId]);
  console.log('Outcomes count:', outcomes.rows.length);
  outcomes.rows.forEach(r => console.log(JSON.stringify(r)));

  console.log('\n=== P2_LABELS ===');
  const labels = await pool.query('SELECT * FROM p2_labels WHERE run_id = $1', [runId]);
  console.log('Labels count:', labels.rows.length);
  labels.rows.forEach(r => console.log(r.account_id, r.label, r.data_origin));

  console.log('\n=== USERS MAPPED TO LABELS & ALARMS ===');
  const users = await pool.query(`
    SELECT u.id, u.name, u.email, l.label, l.data_origin,
           a.ln_e_coord, a.t_det_ms,
           o.blocked, o.t_acq_ms, o.enforcement_level, o.reasons_json
    FROM p2_labels l
    JOIN users u ON u.id = l.account_id
    LEFT JOIN p2_alarms a ON a.account_id = l.account_id AND a.run_id = l.run_id
    LEFT JOIN p2_outcomes o ON o.account_id = l.account_id AND o.run_id = l.run_id
    WHERE l.run_id = $1
    ORDER BY l.label, u.name
  `, [runId]);
  console.table(users.rows);

  console.log('\n=== P2_PAIR_EVIDENCE FOR BOTS ===');
  const botIds = users.rows.filter(u => u.label === 'BOT').map(u => u.id);
  const edges = await pool.query(`
    SELECT e.account_u, u1.name as name_u, e.account_v, u2.name as name_v, e.ln_e, e.n_trials, e.n_hits
    FROM p2_pair_evidence e
    JOIN users u1 ON u1.id = e.account_u
    JOIN users u2 ON u2.id = e.account_v
    WHERE e.run_id = $1 AND (e.account_u = ANY($2) OR e.account_v = ANY($2))
    ORDER BY e.ln_e DESC
  `, [runId, botIds]);
  console.table(edges.rows);

  process.exit(0);
}

check().catch(e => { console.error(e); process.exit(1); });

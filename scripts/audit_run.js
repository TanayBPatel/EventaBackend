import { pool } from '../src/config/database.js';

async function checkAllAccounts() {
  let runId = process.argv[2];
  if (!runId) {
    const latestRunRes = await pool.query('SELECT run_id FROM p2_runs ORDER BY created_at DESC LIMIT 1');
    runId = latestRunRes.rows[0]?.run_id;
  }
  if (!runId) {
    console.error('No runs found in p2_runs');
    process.exit(1);
  }

  // Get labels
  const labelsRes = await pool.query('SELECT * FROM p2_labels WHERE run_id = $1', [runId]);
  const alarmsRes = await pool.query('SELECT * FROM p2_alarms WHERE run_id = $1', [runId]);
  const outcomesRes = await pool.query('SELECT * FROM p2_outcomes WHERE run_id = $1', [runId]);
  const tracesRes = await pool.query('SELECT * FROM p2_evidence_trace WHERE run_id = $1 ORDER BY t_rel_ms ASC', [runId]);
  const edgesRes = await pool.query('SELECT * FROM p2_pair_evidence WHERE run_id = $1', [runId]);
  const usersRes = await pool.query('SELECT id, name, email FROM users');

  const userMap = new Map(usersRes.rows.map(u => [u.id, u]));
  const alarmMap = new Map(alarmsRes.rows.map(a => [a.account_id, a]));
  const outcomeMap = new Map(outcomesRes.rows.map(o => [o.account_id, o]));

  console.log('========================================================================================');
  console.log('ACCOUNT AUDIT FOR RUN:', runId);
  console.log('========================================================================================');

  const rows = [];
  for (const l of labelsRes.rows) {
    const user = userMap.get(l.account_id) || { name: 'Unknown', email: 'Unknown' };
    const alarm = alarmMap.get(l.account_id);
    const outcome = outcomeMap.get(l.account_id);

    // Find traces for this account
    const accTraces = tracesRes.rows.filter(t => t.account_id === l.account_id);
    const maxTrace = accTraces.length > 0 ? Math.max(...accTraces.map(t => Number(t.ln_e_coord))) : 0;
    const lastTrace = accTraces.length > 0 ? Number(accTraces[accTraces.length - 1].ln_e_coord) : 0;

    // Find max pair evidence for this account
    const accEdges = edgesRes.rows.filter(e => e.account_u === l.account_id || e.account_v === l.account_id);
    const maxPairLnE = accEdges.length > 0 ? Math.max(...accEdges.map(e => Number(e.ln_e))) : 0;

    rows.push({
      accountId: l.account_id,
      name: user.name,
      label: l.label,
      dataOrigin: l.data_origin,
      accountLnECoord: alarm ? Number(alarm.ln_e_coord) : lastTrace,
      maxPairLnE: Number(maxPairLnE.toFixed(3)),
      maxTraceLnE: Number(maxTrace.toFixed(3)),
      isAlarmed: Boolean(alarm),
      tDetMs: alarm ? alarm.t_det_ms : null,
      attemptedBooking: Boolean(outcome),
      isBlocked: outcome ? outcome.blocked : false,
      tAcqMs: outcome ? outcome.t_acq_ms : null,
      enforcement: outcome?.enforcement_level || (alarm ? 'L2_RESTRICT' : 'L0_ALLOW'),
    });
  }

  // Sort: BOTs first, then Humans
  rows.sort((a, b) => (b.label === 'BOT' ? 1 : 0) - (a.label === 'BOT' ? 1 : 0) || b.accountLnECoord - a.accountLnECoord);

  console.table(rows);

  console.log('\n=== SUMMARY STATISTICS ===');
  const bots = rows.filter(r => r.label === 'BOT');
  const humans = rows.filter(r => r.label === 'HUMAN');

  const TP = bots.filter(b => b.isAlarmed).length;
  const FN = bots.filter(b => !b.isAlarmed).length;
  const FP = humans.filter(h => h.isAlarmed).length;
  const TN = humans.filter(h => !h.isAlarmed).length;

  console.log(`Total Accounts: ${rows.length}`);
  console.log(`Humans (N=${humans.length}): TP=${TN}, FP=${FP} -> Human FPR = ${(FP / humans.length * 100).toFixed(1)}%`);
  console.log(`Scalpers (N=${bots.length}): TP=${TP}, FN=${FN} -> Scalper Recall = ${(TP / bots.length * 100).toFixed(1)}%`);
  console.log(`Precision = ${TP + FP > 0 ? ((TP / (TP + FP)) * 100).toFixed(1) : 0}%`);
  console.log(`Blocked Scalpers: ${bots.filter(b => b.isBlocked).length} of ${bots.length}`);
  console.log(`Booking Attempted Scalpers: ${bots.filter(b => b.attemptedBooking).length} of ${bots.length}`);

  process.exit(0);
}

checkAllAccounts().catch(e => { console.error(e); process.exit(1); });

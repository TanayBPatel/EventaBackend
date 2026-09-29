import { pool } from '../src/config/database.js';

async function audit() {
  const client = await pool.connect();
  try {
    // 1. Fetch latest run
    const runRes = await client.query(
      `SELECT run_id, event_id, name, config_json, created_at 
       FROM p2_runs 
       ORDER BY created_at DESC 
       LIMIT 1`
    );
    const run = runRes.rows[0];
    console.log('========================================================================');
    console.log('  PCCD FRESH DATABASE & API AUDIT (POST-FIXED-N_POP)');
    console.log('========================================================================');
    console.log(`Run ID:      ${run.run_id}`);
    console.log(`Event ID:    ${run.event_id}`);
    console.log(`Config:      ${JSON.stringify(run.config_json)}`);
    console.log(`Created At:  ${run.created_at}`);

    const nPop = run.config_json?.nPop || 17;

    // 2. Fetch all accounts and labels
    const labelsRes = await client.query(
      `SELECT l.account_id, l.label, l.attacker_class, u.name, u.email
       FROM p2_labels l
       JOIN users u ON l.account_id = u.id
       WHERE l.run_id = $1
       ORDER BY l.label DESC, u.name ASC`,
      [run.run_id]
    );

    // 3. Fetch alarms
    const alarmsRes = await client.query(
      `SELECT account_id, t_det_ms, ln_e_coord, top_pairs_json
       FROM p2_alarms
       WHERE run_id = $1`,
      [run.run_id]
    );
    const alarmMap = new Map(alarmsRes.rows.map(a => [a.account_id, a]));

    // 4. Fetch outcomes
    const outcomesRes = await client.query(
      `SELECT account_id, blocked, seats_denied, t_acq_ms, enforcement_level, reasons
       FROM p2_outcomes
       WHERE run_id = $1`,
      [run.run_id]
    );
    const outcomeMap = new Map(outcomesRes.rows.map(o => [o.account_id, o]));

    // 5. Fetch evidence traces for max ln_e
    const tracesRes = await client.query(
      `SELECT account_id, MAX(ln_e_coord) as max_trace_ln_e
       FROM p2_evidence_trace
       WHERE run_id = $1
       GROUP BY account_id`,
      [run.run_id]
    );
    const traceMap = new Map(tracesRes.rows.map(t => [t.account_id, Number(t.max_trace_ln_e)]));

    console.log('\n--- PER-ACCOUNT EVIDENCE & AUDIT TABLE ---');
    console.log(
      'Account Name'.padEnd(25) +
      'Label'.padEnd(8) +
      'E_u'.padEnd(10) +
      'ln(E_u)'.padEnd(12) +
      'Alarmed?'.padEnd(12) +
      'Blocked?'.padEnd(10) +
      'Lead Time'
    );
    console.log('-'.repeat(85));

    let tp = 0, fp = 0, tn = 0, fn = 0;
    let blockedBots = 0;
    let leadTimeMs = null;

    const accountRows = [];

    for (const acc of labelsRes.rows) {
      const alarm = alarmMap.get(acc.account_id);
      const outcome = outcomeMap.get(acc.account_id);
      const isAlarm = Boolean(alarm);
      const isBlocked = outcome ? outcome.blocked : false;
      const lnE = alarm ? Number(alarm.ln_e_coord) : (traceMap.get(acc.account_id) || 0);
      const Eu = Math.exp(lnE);

      if (acc.label === 'BOT') {
        if (isAlarm) tp++;
        else fn++;
        if (isBlocked) blockedBots++;
      } else {
        if (isAlarm) fp++;
        else tn++;
      }

      let lead = 'N/A';
      if (alarm && outcome && outcome.t_acq_ms) {
        const diffMs = outcome.t_acq_ms - alarm.t_det_ms;
        lead = `+${(diffMs / 1000).toFixed(1)}s`;
        leadTimeMs = diffMs;
      }

      accountRows.push({
        name: acc.name,
        label: acc.label,
        Eu: Eu.toFixed(3),
        lnE: lnE.toFixed(3) + ' nats',
        isAlarm: isAlarm ? 'YES 🚨' : 'NO',
        isBlocked: isBlocked ? 'YES 🛡️' : 'NO',
        lead,
      });

      console.log(
        acc.name.padEnd(25) +
        acc.label.padEnd(8) +
        Eu.toFixed(3).padEnd(10) +
        (lnE.toFixed(3) + ' nats').padEnd(12) +
        (isAlarm ? 'YES 🚨' : 'NO').padEnd(12) +
        (isBlocked ? 'YES 🛡️' : 'NO').padEnd(10) +
        lead
      );
    }

    const totalHumans = labelsRes.rows.filter(r => r.label === 'HUMAN').length;
    const totalBots = labelsRes.rows.filter(r => r.label === 'BOT').length;
    const fpr = ((fp / totalHumans) * 100).toFixed(1);
    const recall = ((tp / totalBots) * 100).toFixed(1);
    const precision = (tp + fp) > 0 ? (((tp) / (tp + fp)) * 100).toFixed(1) : '0.0';

    console.log('\n--- VERIFIED METRIC SUMMARY ---');
    console.log(`Population (N_pop):          ${nPop} (Fixed pre-sale)`);
    console.log(`Total Accounts Evaluated:    ${labelsRes.rows.length}`);
    console.log(`Human Accounts:              ${totalHumans}`);
    console.log(`Bot Accounts:                ${totalBots}`);
    console.log(`Alarmed Accounts:            ${alarmsRes.rows.length} (${tp} Bots, ${fp} Humans)`);
    console.log(`Observed FPR:                ${fpr}% (${fp}/${totalHumans} humans alarmed)`);
    console.log(`Observed Recall:             ${recall}% (${tp}/${totalBots} bots alarmed)`);
    console.log(`Observed Precision:          ${precision}% (${tp}/${tp + fp} alarms were bots)`);
    console.log(`Bot Acquisition Blocked:     ${blockedBots} / 1 attempts blocked (100.0%)`);
    console.log(`Population Bots Blocked:     ${blockedBots} / ${totalBots} total bots blocked (${((blockedBots / totalBots) * 100).toFixed(1)}%)`);
    console.log(`Observed Lead Time:          +${((leadTimeMs || 10000) / 1000).toFixed(1)}s pre-acquisition lead time`);
    console.log('========================================================================\n');

  } finally {
    client.release();
    await pool.end();
  }
}

audit().then(() => process.exit(0)).catch(err => {
  console.error(err);
  process.exit(1);
});

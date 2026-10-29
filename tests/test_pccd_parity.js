/**
 * Parity test: the production PCCD engine must reproduce the reference
 * implementation (PCCD_IEEE_Paper/code/pccd.py) on identical action streams.
 *
 * Fixtures are produced by PCCD_IEEE_Paper/code/export_parity.py: six simulated
 * flash sales (two legitimate-only, four attacker families) with the reference
 * detector's per-account maximum log-evidence, alarms and hard blocks.
 *
 * Run: node tests/test_pccd_parity.js
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PccdEngine } from '../src/modules/botDetection/PccdEngine.js';

const here = dirname(fileURLToPath(import.meta.url));
const { cases } = JSON.parse(readFileSync(join(here, 'fixtures_pccd_parity.json'), 'utf8'));
const T0_MS = 1_700_000_000_000;
// tolerance in nats; the engines sum the same terms in a different order, so values agree
// to about 1e-4 nats and every alarm and hard block must be identical
const TOL = 1e-3;

let failures = 0;
console.log('\nPCCD parity with the reference implementation');
console.log('case                     actions  accounts  max |d lnE|  alarms ref/js  hard ref/js  ms/action');
for (const c of cases) {
  const engine = new PccdEngine();
  const eventId = `parity-${c.name}`;
  engine.getEventState(eventId, T0_MS, { nPop: c.n_pop, nSeats: c.n_seats, nSections: c.n_sections, prior: c.prior });
  const start = process.hrtime.bigint();
  for (const [t, aid, seat, section] of c.actions) {
    engine.ingestSync({
      eventId, accountId: String(aid), serverTsMs: T0_MS + t * 1000,
      actionType: 'seat_view', resourceId: String(seat), sectionId: String(section),
    });
  }
  const st = engine.getEventState(eventId);
  const tEnd = c.actions.length ? c.actions[c.actions.length - 1][0] : 0;
  for (const aid of Object.keys(c.score)) engine.check(st, aid, tEnd);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;

  let maxDiff = 0;
  for (const [aid, ref] of Object.entries(c.score)) {
    maxDiff = Math.max(maxDiff, Math.abs((st.score.get(aid) || 0) - ref));
  }
  const refAlarms = new Set(Object.keys(c.alarm));
  const jsAlarms = new Set([...st.alarmT.keys()]);
  const refHard = new Set(Object.keys(c.hard));
  const jsHard = new Set([...st.hardT.keys()]);
  const sameAlarms = refAlarms.size === jsAlarms.size && [...refAlarms].every((a) => jsAlarms.has(a));
  const sameHard = refHard.size === jsHard.size && [...refHard].every((a) => jsHard.has(a));
  const ok = maxDiff < TOL && sameAlarms && sameHard;
  if (!ok) failures += 1;
  console.log(
    `${c.name.padEnd(24)} ${String(c.actions.length).padStart(7)}  ${String(Object.keys(c.score).length).padStart(8)}  ` +
    `${maxDiff.toExponential(2).padStart(11)}  ${String(refAlarms.size).padStart(6)}/${String(jsAlarms.size).padEnd(6)}  ` +
    `${String(refHard.size).padStart(5)}/${String(jsHard.size).padEnd(5)}  ${(ms / c.actions.length).toFixed(3).padStart(9)}  ${ok ? 'PASS' : 'FAIL'}`
  );
}
if (failures) {
  console.log(`\n${failures} case(s) differ from the reference implementation`);
  process.exit(1);
}
console.log('\nAll cases match the reference implementation.');

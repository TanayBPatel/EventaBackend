/**
 * Unit tests for the PCCD engine (src/modules/botDetection/PccdEngine.js).
 *
 * 1. Likelihood-ratio arithmetic
 * 2. Timing calibrator: h(1) = 1/2, non-increasing, integrates to one
 * 3. Independent crowd: no alarm
 * 4. Coordinated ring: alarmed and restricted before the sale opens
 * 5. Exact backfill of misses that preceded the first hit
 * 6. Initial value, fixed population weights and the lazy-tracking threshold
 * 7. The adaptive sleeve is self-financing (a rebalance does not change E)
 * 8. A pair of friends is flagged with friction, not blocked
 *
 * Run: node tests/test_pccd_engine.js
 */
import { PccdEngine, lagCalibrator } from '../src/modules/botDetection/PccdEngine.js';

const T0 = 1_700_000_000_000;
let passed = 0;
const assert = (cond, msg) => { if (!cond) throw new Error(`FAIL: ${msg}`); };
const test = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

// deterministic PRNG (mulberry32; 32-bit integer arithmetic, so it does not cycle early)
let seed = 12345;
const rand = () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
};

function crowdStream(engine, eventId, { n = 300, seats = 200, sections = 8, from = -120, to = 60 }) {
  // independent buyers with Zipf-like seat popularity, acting every few seconds
  const actions = [];
  for (let i = 0; i < n; i++) {
    let t = from + rand() * 20;
    while (t < to) {
      const r = rand();
      const seat = Math.min(seats - 1, Math.floor(seats * r * r));        // popular low-numbered seats
      actions.push([t, `h${i}`, seat, Math.floor(seat / (seats / sections))]);
      t += 2 + rand() * 6;
    }
  }
  return actions;
}

function run(engine, eventId, actions) {
  actions.sort((a, b) => a[0] - b[0]);
  for (const [t, aid, seat, sec] of actions) {
    engine.ingestSync({ eventId, accountId: aid, serverTsMs: T0 + t * 1000, actionType: 'seat_view',
      resourceId: String(seat), sectionId: String(sec) });
  }
  return engine.getEventState(eventId);
}

console.log('\nPCCD engine unit tests');

test('likelihood-ratio arithmetic', () => {
  const e = new PccdEngine();
  const rare = e.calcTrialLogRatio(0.5, true, 0.01);
  const pop = e.calcTrialLogRatio(0.5, true, 0.4);
  const miss = e.calcTrialLogRatio(0.5, false, 0.01);
  assert(Math.abs(rare - Math.log(1 + 0.5 * 99)) < 1e-12, 'hit on rare cell');
  assert(rare > pop && miss < 0, 'rare hit > popular hit, miss negative');
});

test('timing calibrator', () => {
  assert(lagCalibrator(1) === 0.5, 'h(1) = 1/2');
  let prev = Infinity;
  for (let k = 1; k <= 100000; k++) {
    const h = lagCalibrator(k / 100000);
    assert(h <= prev + 1e-12, 'h non-increasing'); prev = h;
  }
  // integral over (1e-300, 1] on a log grid (h has an integrable singularity at 0)
  let integral = 0; const steps = 400000; const lo = Math.log(1e-300);
  for (let k = 0; k < steps; k++) {
    const x0 = lo * (1 - k / steps); const x1 = lo * (1 - (k + 1) / steps);
    const p0 = Math.exp(x0); const p1 = Math.exp(x1);
    integral += 0.5 * (lagCalibrator(p0) + lagCalibrator(p1)) * (p1 - p0);
  }
  assert(integral <= 1 && integral > 0.99, `integral of h is at most 1 (${integral.toFixed(4)})`);
});

test('independent crowd raises no alarm', () => {
  const e = new PccdEngine();
  e.getEventState('null', T0, { nPop: 300, nSeats: 200, nSections: 8 });
  const st = run(e, 'null', crowdStream(e, 'null', {}));
  const maxLn = Math.max(0, ...st.score.values());
  assert(st.alarmT.size === 0, `no alarm on 300 independent accounts (max ln E ${maxLn.toFixed(2)})`);
});

test('coordinated ring is alarmed before on-sale', () => {
  const e = new PccdEngine();
  e.getEventState('ring', T0, { nPop: 308, nSeats: 200, nSections: 8 });
  const actions = crowdStream(e, 'ring', {});
  const targets = [150, 161, 172, 183, 194, 155, 166, 177];          // unpopular seats
  for (let r = 0; r < 20; r++) {
    const t = -100 + r * 4.5;
    for (let j = 0; j < 8; j++) {
      const seat = targets[r % targets.length];
      actions.push([t + j * 0.03, `bot${j}`, seat, Math.floor(seat / 25)]);
    }
  }
  const st = run(e, 'ring', actions);
  const bots = [...Array(8).keys()].map((j) => `bot${j}`);
  assert(bots.every((b) => st.alarmT.has(b) && st.alarmT.get(b) < 0), 'every ring member alarmed before t = 0');
  const lvl = e.summarize(st, 'bot0', 0).enforcementLevel;
  assert(lvl === 'L2_RESTRICT' || lvl === 'L3_BLOCK', `ring member restricted (${lvl})`);
  assert([...st.alarmT.keys()].every((a) => a.startsWith('bot')), 'no crowd account alarmed');
});

test('exact backfill of earlier misses', () => {
  const e = new PccdEngine({ aMin: 0 });
  e.getEventState('bf', T0, { nPop: 10 });
  // u and v are co-active in three 2-s bins on different seats, then hit in the fourth
  const acts = [[0.1, 'u', 1, 0], [0.2, 'v', 2, 0], [2.1, 'u', 3, 0], [2.2, 'v', 4, 0],
    [4.1, 'u', 5, 0], [4.2, 'v', 6, 0], [6.1, 'u', 7, 0], [6.2, 'v', 7, 0]];
  const st = run(e, 'bf', acts);
  const key = e.pairKey('u', 'v');
  const ci = e.configs.findIndex(([r, d]) => r === 'seat' && d === 2);
  const pc = st.pairs[ci].get(key);
  assert(pc && pc.nHits === 1 && pc.nCoactive === 4, `one hit, four co-active trials (got ${pc?.nHits}/${pc?.nCoactive})`);
});

test('initial value, fixed weights, threshold', () => {
  const e = new PccdEngine();
  const st = e.getEventState('w', T0, { nPop: 20 });
  const s0 = e.recalculateAccountEvidence(st, 'unseen', T0);
  assert(s0.ECoord === 1 && s0.lnECoord === 0, 'E starts at 1');
  assert(Math.abs(s0.thresholdNats - Math.log(101)) < 1e-4, 'threshold ln(1/alpha + 1) = 4.62');
  assert(Math.abs(e.weight(st) - 1 / 19) < 1e-15, 'partner weight 1/(N-1) with N fixed before the sale');
});

test('sleeve rebalance is self-financing', () => {
  const e = new PccdEngine({ aMin: 0 });
  const st = e.getEventState('sl', T0, { nPop: 50, nSeats: 200, nSections: 8 });
  const acts = [];
  for (let r = 0; r < 6; r++) {
    acts.push([r * 2 + 0.1, 'a', 120 + r, 4], [r * 2 + 0.15, 'b', 120 + r, 4], [r * 2 + 0.4, 'c', 10 + r, 0]);
  }
  run(e, 'sl', acts);
  e.refresh(st, 'a');
  const before = e.E(st, 'a');
  e.rebalance(st, 'a', 100);
  const after = e.E(st, 'a');
  assert(Math.abs(before - after) < 1e-9 * Math.max(1, before), `E unchanged by rebalance (${before} vs ${after})`);
});

test('friends are flagged with friction, not blocked', () => {
  const e = new PccdEngine({ aMin: 0 });
  const st = e.getEventState('fr', T0, { nPop: 400, nSeats: 200, nSections: 8 });
  const acts = [];
  for (let r = 0; r < 25; r++) acts.push([r * 2 + 0.2, 'f1', 140 + r, 5], [r * 2 + 0.25, 'f2', 140 + r, 5]);
  run(e, 'fr', acts);
  const s = e.summarize(st, 'f1', 60);
  assert(s.isAlarm, 'the pair is alarmed');
  assert(s.enforcementLevel === 'L1_FRICTION', `group of two gets friction (${s.enforcementLevel})`);
});

console.log(`\nALL PCCD ENGINE TESTS PASSED (${passed}/8)\n`);

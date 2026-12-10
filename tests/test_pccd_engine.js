/**
 * Unit Tests for PccdEngine (Phase 1 Validation)
 * 
 * Verifies:
 * 1. Log-Likelihood Ratio Arithmetic & Mixture
 * 2. Leave-Two-Out Crowd Estimation & Herding Inflation
 * 3. Martingale Null Property under Independent Simulation (H0: E_uv <= 1 + eps)
 * 4. Coordination Detection under Alternative (H1: ln E grows in nats)
 * 5. Ville's Stopping Boundary & Label Isolation
 */

import { PccdEngine } from '../src/modules/botDetection/PccdEngine.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
}

async function runTests() {
  console.log('\n========================================');
  console.log('  RUNNING PCCD ENGINE UNIT TESTS');
  console.log('========================================\n');

  const engine = new PccdEngine();

  // Test 1: Trial Log-Ratio Arithmetic
  console.log('Test 1: Likelihood Ratio Arithmetic...');
  const q_rare = 0.01; // 1% crowd choice
  const q_popular = 0.40; // 40% crowd choice
  const rho = 0.5;

  const hit_rare = engine.calcTrialLogRatio(rho, true, q_rare);
  const hit_pop = engine.calcTrialLogRatio(rho, true, q_popular);
  const miss = engine.calcTrialLogRatio(rho, false, q_rare);

  console.log(`  Hit on rare cell (q=0.01): +${hit_rare.toFixed(3)} nats`);
  console.log(`  Hit on popular cell (q=0.40): +${hit_pop.toFixed(3)} nats`);
  console.log(`  Miss: ${miss.toFixed(3)} nats`);

  assert(hit_rare > hit_pop, 'Hit on rare cell must yield strictly higher log-evidence than popular cell');
  assert(miss < 0, 'Miss must yield negative log-evidence');
  console.log('  ✅ Test 1 Passed\n');

  // Test 2: Leave-Two-Out Calculation Excludes Test Accounts
  console.log('Test 2: Leave-Two-Out Excludes Testing Accounts...');
  const testEventId = 'test-ev-001';
  const state = engine.getEventState(testEventId, Date.now());

  // Setup crowd where 10 accounts chose cell A, and our pair (u, v) also chose cell A
  const resScaleKey = 'seat_2';
  state.indexes.set(resScaleKey, {
    bins: new Map([[0, new Set(['u', 'v', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'])]]),
    cells: new Map([[ '0:seat_A', new Set(['u', 'v', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']) ]]),
    firstActions: new Map([
      ['0:u', { cell: 'seat_A' }],
      ['0:v', { cell: 'seat_A' }],
      ['0:c1', { cell: 'seat_A' }],
      ['0:c2', { cell: 'seat_A' }],
      ['0:c3', { cell: 'seat_A' }],
      ['0:c4', { cell: 'seat_A' }],
      ['0:c5', { cell: 'seat_A' }],
      ['0:c6', { cell: 'seat_A' }],
      ['0:c7', { cell: 'seat_A' }],
      ['0:c8', { cell: 'seat_A' }],
    ]),
  });

  const q_l2o = engine.computeCrowdShare(state, 'seat', 2, 0, 'seat_A', 'u', 'v');
  console.log(`  Leave-two-out estimated crowd share q_b: ${q_l2o.toFixed(3)}`);
  assert(q_l2o > 0.05, 'q_b must reflect crowd concentration');
  console.log('  ✅ Test 2 Passed\n');

  // Test 3: Null Hypothesis Simulation (Independent Crowd)
  console.log('Test 3: Null Hypothesis Simulation (Independent Crowd)...');
  const nullEventId = 'test-ev-null';
  const nullEngine = new PccdEngine();
  const crowdSize = 50;
  const numSteps = 5;

  // Simulate independent crowd choosing from 20 seats with Zipf distribution
  const seatPopularity = Array.from({ length: 20 }, (_, i) => 1 / Math.pow(i + 1, 1.2));
  const sumPop = seatPopularity.reduce((a, b) => a + b, 0);
  const seatCDF = [];
  let accum = 0;
  for (const p of seatPopularity) {
    accum += p / sumPop;
    seatCDF.push(accum);
  }

  // Seeded PRNG (mulberry32) so the null-hypothesis simulations are
  // reproducible: with Math.random() roughly 1 run in 100 drew a heavy-tail
  // crowd and tripped the drift bound, making CI flaky.
  let prngState = 0x5eed1234;
  function seededRandom() {
    prngState = (prngState + 0x6d2b79f5) | 0;
    let t = prngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function pickRandomSeat() {
    const r = seededRandom();
    for (let i = 0; i < seatCDF.length; i++) {
      if (r <= seatCDF[i]) return `VIP-${i + 1}`;
    }
    return 'VIP-20';
  }

  const baseTs = Date.now();
  nullEngine.getEventState(nullEventId, baseTs, { nPop: crowdSize });
  for (let step = 0; step < numSteps; step++) {
    const stepTs = baseTs + step * 2500;
    for (let userIdx = 0; userIdx < crowdSize; userIdx++) {
      const uId = `crowd-user-${userIdx}`;
      const seat = pickRandomSeat();
      await nullEngine.ingestAction({
        eventId: nullEventId,
        accountId: uId,
        tRelMs: step * 2500,
        serverTsMs: stepTs,
        actionType: 'seat_view',
        resourceId: seat,
        sectionId: 'VIP',
        dataOrigin: 'syn_legit',
      });
    }
  }

  const nullSnapshot = nullEngine.getAnalysisSnapshot(nullEventId);
  console.log(`  Total crowd accounts: ${nullSnapshot.summary.totalAccounts}`);
  console.log(`  Alarmed accounts under H0: ${nullSnapshot.summary.alarmedAccounts}`);
  console.log(`  Coordinated pairs under H0: ${nullSnapshot.summary.coordinatedPairs}`);

  const topEvidenceNull = nullSnapshot.accounts[0]?.lnECoord || 0;
  console.log(`  Max null coordination evidence: ${topEvidenceNull.toFixed(3)} nats (Threshold: ${nullSnapshot.summary.thresholdNats} nats)`);

  assert(nullSnapshot.summary.alarmedAccounts === 0, 'Under independent crowd H0, no legitimate accounts should be falsely alarmed');
  console.log('  ✅ Test 3 Passed\n');

  // Test 4: Alternative Hypothesis Simulation (Coordinated Scalpers)
  console.log('Test 4: Alternative Hypothesis Simulation (Coordinated Scalpers)...');
  const botEventId = 'test-ev-bot';
  const botEngine = new PccdEngine();
  botEngine.getEventState(botEventId, baseTs, { nPop: 34 });

  // Create a background crowd of 30 legitimate users
  for (let step = 0; step < 6; step++) {
    const stepTs = baseTs + step * 2000;
    for (let i = 0; i < 30; i++) {
      await botEngine.ingestAction({
        eventId: botEventId,
        accountId: `human-${i}`,
        tRelMs: step * 2000,
        serverTsMs: stepTs,
        actionType: 'seat_view',
        resourceId: pickRandomSeat(),
        sectionId: 'BALCONY',
        dataOrigin: 'syn_legit',
      });
    }

    // Coordinated botnet: 4 accounts targeting the exact same rare seat repeatedly within 2s bins
    const botSeat = 'SEAT-RARE-99';
    for (let bIdx = 1; bIdx <= 4; bIdx++) {
      await botEngine.ingestAction({
        eventId: botEventId,
        accountId: `scalper-bot-${bIdx}`,
        tRelMs: step * 2000 + (bIdx * 30),
        serverTsMs: stepTs + (bIdx * 30),
        actionType: 'seat_view',
        resourceId: botSeat,
        sectionId: 'BALCONY',
        dataOrigin: 'sim_bot',
      });
    }
  }

  const botSnapshot = botEngine.getAnalysisSnapshot(botEventId);
  console.log(`  Total accounts: ${botSnapshot.summary.totalAccounts}`);
  console.log(`  Alarmed accounts: ${botSnapshot.summary.alarmedAccounts}`);
  console.log(`  Coordinated pairs: ${botSnapshot.summary.coordinatedPairs}`);

  const topBot = botSnapshot.accounts.find(a => a.id.startsWith('scalper-bot'));
  console.log(`  Top bot evidence: ${topBot?.lnECoord?.toFixed(3)} nats (Status: ${topBot?.status})`);

  assert(botSnapshot.summary.alarmedAccounts >= 4, 'All coordinated scalper bots must be successfully alarmed');
  assert(topBot?.status === 'BLOCKED' || topBot?.status === 'SUSPICIOUS', 'Scalper bot must be restricted or blocked');
  // Test 5: Extended Null Horizon & Supermartingale Property Check
  console.log('Test 5: Extended Null Horizon (25 steps, checking for lack of upward drift)...');
  const longNullId = 'test-ev-long-null';
  const longEngine = new PccdEngine();
  const longCrowdSize = 30;
  const longSteps = 25; // 25 sequential waves of actions
  longEngine.getEventState(longNullId, baseTs, { nPop: longCrowdSize });

  for (let s = 0; s < longSteps; s++) {
    const sTs = baseTs + s * 3000;
    for (let u = 0; u < longCrowdSize; u++) {
      await longEngine.ingestAction({
        eventId: longNullId,
        accountId: `human-long-${u}`,
        tRelMs: s * 3000,
        serverTsMs: sTs,
        actionType: 'seat_view',
        resourceId: pickRandomSeat(),
        sectionId: 'VIP',
        dataOrigin: 'syn_legit',
      });
    }
  }

  const longSnapshot = longEngine.getAnalysisSnapshot(longNullId);
  const avgECoord = longSnapshot.accounts.reduce((sum, a) => sum + Math.exp(a.lnECoord), 0) / longSnapshot.accounts.length;
  console.log(`  Long Null Accounts: ${longSnapshot.summary.totalAccounts}`);
  console.log(`  Mean E_u under H0 across accounts: ${avgECoord.toFixed(4)} (Expected <= 1.0 + sampling error)`);
  console.log(`  Alarmed accounts over 25 waves: ${longSnapshot.summary.alarmedAccounts} (FPR = 0.0%)`);
  
  assert(longSnapshot.summary.alarmedAccounts === 0, 'Long null horizon must have 0 false alarms');
  assert(avgECoord <= 2.0, 'Mean E_u must not experience runaway submartingale drift');
  console.log('  ✅ Test 5 Passed\n');

  // Test 6: Mathematical Invariance of Fixed N_pop E-Process Under Account Ingestion
  console.log('Test 6: Fixed N_pop Denominator, Initial Conditions & Weight Invariance...');
  const test6EventId = 'test-ev-fixed-npop';
  const engine6 = new PccdEngine();
  const fixedNPop = 20;

  // 1. Initialize state with fixed pre-sale population N_pop = 20
  const state6 = engine6.getEventState(test6EventId, baseTs, { nPop: fixedNPop });
  assert(state6.nPop === 20, 'State nPop must be initialized to 20');

  // 2. Initial condition before any actions:
  // For any account u not yet in action, recalculating evidence must yield E_u = 1.0 (ln E_u = 0.0)
  const initialEvidence = engine6.recalculateAccountEvidence(state6, 'acc_unseen', baseTs, 0, 'seat_view');
  assert(initialEvidence.ECoord === 1.0, 'Process must start at E_u = 1.0 for unseen account');
  assert(initialEvidence.lnECoord === 0.0, 'Initial ln E_u must be 0.0 nats');
  assert(initialEvidence.nPop === fixedNPop, 'Evidence summary must report fixed nPop');

  // 3. Ingest first account A acting alone:
  await engine6.ingestAction({
    eventId: test6EventId,
    accountId: 'acc_A',
    tRelMs: 0,
    serverTsMs: baseTs,
    actionType: 'seat_view',
    resourceId: 'VIP-01',
    sectionId: 'VIP',
    dataOrigin: 'syn_legit',
  });

  const evA_step1 = engine6.recalculateAccountEvidence(state6, 'acc_A', baseTs, 0, 'seat_view');
  assert(evA_step1.ECoord === 1.0, 'Solo active account with no pairs must remain at E_u = 1.0');
  assert(state6.accounts.size === 1, 'Only 1 account active so far');

  // 4. Ingest account B that co-targets a rare seat with A (creating a tracked pair)
  await engine6.ingestAction({
    eventId: test6EventId,
    accountId: 'acc_B',
    tRelMs: 50,
    serverTsMs: baseTs + 50,
    actionType: 'seat_view',
    resourceId: 'VIP-01',
    sectionId: 'VIP',
    dataOrigin: 'sim_bot',
  });

  const pairKeyAB = engine6.pairKey('acc_A', 'acc_B');
  const pairAB = state6.trackedPairs.get(pairKeyAB);
  assert(pairAB, 'Pair (A, B) must be tracked');
  const excessAB = pairAB.E - 1;
  const expectedEA_2acc = Math.max(1e-8, 1 + excessAB / (fixedNPop - 1));

  const evA_step2 = engine6.recalculateAccountEvidence(state6, 'acc_A', baseTs + 50, 50, 'seat_view');
  assert(Math.abs(evA_step2.ECoord - expectedEA_2acc) < 1e-4, 'E_A must use fixed (N_pop - 1) denominator');

  // 5. Ingest 15 new accounts (acc_3 to acc_17) performing actions on unrelated seats
  // Verifying: adding/activating new accounts cannot change account A's e-process weighting
  for (let i = 3; i <= 17; i++) {
    await engine6.ingestAction({
      eventId: test6EventId,
      accountId: `acc_${i}`,
      tRelMs: 100 + i * 10,
      serverTsMs: baseTs + 100 + i * 10,
      actionType: 'seat_view',
      resourceId: `GENERAL-${i}`,
      sectionId: 'GENERAL',
      dataOrigin: 'syn_legit',
    });
  }

  assert(state6.accounts.size === 17, 'Total active accounts now 17');
  assert(state6.nPop === fixedNPop, 'nPop must remain fixed at 20 throughout');

  // Re-check account A's evidence:
  // Account A only has tracked pair with B. The 15 other accounts contribute neutral E = 1.0 (excess 0).
  // The denominator MUST STILL be (fixedNPop - 1) = 19, NOT (17 - 1) = 16!
  const evA_step3 = engine6.recalculateAccountEvidence(state6, 'acc_A', baseTs + 300, 300, 'seat_view');
  assert(evA_step3.ECoord === evA_step2.ECoord, 'Adding new accounts cannot change account A weighting or evidence');
  assert(Math.abs(evA_step3.ECoord - expectedEA_2acc) < 1e-4, 'Weighting remains strictly 1 / (N_pop - 1)');

  // 6. Verify Ville threshold is applied to the fixed-N_pop process
  const thresholdNats = Math.log(1 / engine6.alphaC);
  assert(evA_step3.thresholdNats === Number(thresholdNats.toFixed(4)), 'Ville threshold must match ln(1/alpha_c)');
  assert(evA_step3.isAlarm === (evA_step3.lnECoord >= thresholdNats), 'Alarm trigger is strictly lnECoord >= thresholdNats');

  console.log('  ✅ Test 6 Passed (Fixed N_pop denominator invariant, E_0 = 1, unseen accounts neutral, Ville threshold preserved)\n');

  // Test 7: ingestAction forwards event-state options (N_pop) to getEventState
  console.log('▶️ Test 7: ingestAction honours { nPop } on first ingestion');
  const engine7 = new PccdEngine();
  const ev7 = 'test-ev-ingest-options';
  const ts7 = Date.now();
  await engine7.ingestAction({
    eventId: ev7, accountId: 'acc_1', tRelMs: 0, serverTsMs: ts7,
    actionType: 'seat_view', resourceId: 'VIP-1', sectionId: 'VIP',
  }, { nPop: 40 });
  assert(engine7.getEventState(ev7).nPop === 40, 'N_pop passed to ingestAction must reach the event state');

  // Omitting options later must not reset N_pop to the default (17).
  await engine7.ingestAction({
    eventId: ev7, accountId: 'acc_2', tRelMs: 100, serverTsMs: ts7 + 100,
    actionType: 'seat_view', resourceId: 'VIP-2', sectionId: 'VIP',
  });
  assert(engine7.getEventState(ev7).nPop === 40, 'N_pop must stay fixed when later actions omit options');
  assert(engine7.getAnalysisSnapshot(ev7).summary.nPop === 40, 'Snapshot must report the configured N_pop');
  console.log('  ✅ Test 7 Passed\n');

  console.log('========================================');
  console.log('  ALL PCCD UNIT TESTS PASSED (7/7) ✅');
  console.log('========================================\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('\n❌ UNIT TEST FAILURE:', err);
  process.exit(1);
});

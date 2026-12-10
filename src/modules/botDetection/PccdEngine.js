/**
 * Popularity-Calibrated Coordination Detection (PCCD) Engine
 * 
 * Implements:
 * 1. Crowd-Conditioned Null Model (leave-two-out q_b with herding inflation φ)
 * 2. Multi-scale (Δ ∈ {2s, 10s, 60s, 300s}) and Multi-resolution (seat, section) Discretization
 * 3. Exact Pairwise Likelihood-Ratio E-Process across ρ-mixture {0.1, 0.3, 0.5, 0.8}
 * 4. Lazy Pair Tracking with Retroactive Backfill
 * 5. Account-Level Martingale Aggregation (Ville's Inequality Bound)
 * 6. Graduated, Harm-Aware Enforcement (L0 Allow, L1 Friction, L2 Restrict, L3 Block)
 * 
 * STRICT LABEL ISOLATION:
 * This engine operates solely on action streams. It NEVER accesses p2_labels
 * or external ground-truth flags.
 */

import { pool } from '../../config/database.js';
import redis from '../../config/redis.js';

export const SCALES_SEC = [2, 10, 60, 300];
export const RESOLUTIONS = ['seat', 'section'];
export const RHO_GRID = [0.1, 0.3, 0.5, 0.8];
export const DEFAULT_ALPHA_C = 0.007; // ln(1/α_c) ≈ 4.96 nats
export const HARD_ALPHA = 1e-4;       // ln(1/α_hard) ≈ 9.21 nats
export const HERDING_INFLATION_PHI = 1.5;
export const PSEUDOCOUNT_A = 0.5;
export const NEIGHBORHOOD_H = 5;

export class PccdEngine {
  constructor(options = {}) {
    this.alphaC = options.alphaC || DEFAULT_ALPHA_C;
    this.alphaHard = options.alphaHard || HARD_ALPHA;
    this.phi = options.phi || HERDING_INFLATION_PHI;
    this.pseudocount = options.pseudocount || PSEUDOCOUNT_A;
    this.neighborhoodH = options.neighborhoodH || NEIGHBORHOOD_H;
    this.displayThresholdNats = options.displayThresholdNats || Math.log(20); // ln 20 ≈ 3.0 nats
    this.uniformQ = Boolean(options.uniformQ); // Baseline B8 uncalibrated uniform null q = 1/|C_e|
    this.totalCells = options.totalCells || 50;

    // In-memory or local cache structures for streaming session
    // Map: eventId -> state
    this.eventStates = new Map();
  }

  /**
   * Initialize or retrieve state for an event with fixed population N_pop
   */
  getEventState(eventId, onSaleTimeMs = Date.now(), options = {}) {
    if (!this.eventStates.has(eventId)) {
      const nPop = typeof options === 'number' ? options : (options?.nPop || options?.population || 17);
      this.eventStates.set(eventId, {
        eventId,
        t0: onSaleTimeMs,
        nPop: Math.max(2, nPop),
        accounts: new Set(),
        totalCellsEstimate: this.totalCells,
        // Inverted indexes per (resolution, scale):
        indexes: new Map(),
        // Tracked pairs: pairKey(u, v) -> { u, v, trialsByScaleRes, lnE, E }
        trackedPairs: new Map(),
        // Per-account evidence: accountId -> { lnECoord, ECoord, isAlarm, tDet, topPairs }
        accountEvidence: new Map(),
      });
    }
    const state = this.eventStates.get(eventId);
    if (options && typeof options === 'object' && options.nPop) {
      state.nPop = Math.max(2, options.nPop);
    } else if (typeof options === 'number') {
      state.nPop = Math.max(2, options);
    }
    return state;
  }

  /**
   * Map resource to cell at resolution ℓ
   */
  resolveCell(resolution, resourceId, sectionId) {
    if (resolution === 'section') {
      return sectionId || (resourceId ? `sec_${String(resourceId).split(/[-_]/)[0]}` : 'sec_general');
    }
    return resourceId ? `seat_${resourceId}` : (sectionId ? `seat_in_${sectionId}` : 'seat_general');
  }

  /**
   * Deterministic ordering for pair key: ensures u < v
   */
  pairKey(u, v) {
    return u < v ? `${u}:${v}` : `${v}:${u}`;
  }

  /**
   * Compute leave-two-out crowd share q_b
   */
  computeCrowdShare(state, res, delta, b, targetCell, accountU, accountV) {
    const totalCells = state.totalCellsEstimate || 50;

    // Baseline B8: PCCD without popularity calibration (uniform q = 1 / |C_e|)
    if (this.uniformQ) {
      return 1 / totalCells;
    }

    const resScaleKey = `${res}_${delta}`;
    const idx = state.indexes.get(resScaleKey);
    if (!idx) return 0.5;

    let totalActive = 0;
    let cellActive = 0;

    // Window [b - H, b]
    for (let offset = 0; offset <= this.neighborhoodH; offset++) {
      const pastBin = b - offset;
      const binActiveAccounts = idx.bins.get(pastBin);
      if (binActiveAccounts) {
        for (const acc of binActiveAccounts) {
          // Leave-two-out: exclude accountU and accountV
          if (acc !== accountU && acc !== accountV) {
            totalActive++;
            const fa = idx.firstActions.get(`${pastBin}:${acc}`);
            if (fa && fa.cell === targetCell) {
              cellActive++;
            }
          }
        }
      }
    }
    const a = this.pseudocount;

    // Smoothed leave-two-out share:
    let q = (cellActive + a) / (totalActive + a * totalCells);

    // Apply herding inflation φ (ensures conservative null matching)
    q = Math.min(1.0, this.phi * q);

    // Clamp to [0.001, 0.999] for numerical stability in ln(1/q)
    return Math.max(0.001, Math.min(0.999, q));
  }

  /**
   * Log-likelihood ratio for single trial
   */
  calcTrialLogRatio(rho, isHit, q) {
    if (isHit) {
      return Math.log(1 + rho * ((1 - q) / q));
    } else {
      return Math.log(1 - rho);
    }
  }

  /**
   * Compute E_uv across scales and resolutions
   */
  computePairEvidence(pairData) {
    const scalesCount = SCALES_SEC.length;
    const resCount = RESOLUTIONS.length;
    const totalCombinations = scalesCount * resCount;

    let sumEuv = 0;
    const allHits = [];

    for (const res of RESOLUTIONS) {
      for (const delta of SCALES_SEC) {
        const resScaleKey = `${res}_${delta}`;
        const trialData = pairData.trialsByScaleRes.get(resScaleKey) || { n: 0, h: 0, hits: [] };
        const { n, h, hits } = trialData;

        if (hits && hits.length > 0) {
          allHits.push(...hits);
        }

        if (n === 0) {
          sumEuv += 1.0; // neutral e-value when no co-active bins
          continue;
        }

        // Mixture over ρ ∈ {0.1, 0.3, 0.5, 0.8}
        let mixtureE = 0;
        for (const rho of RHO_GRID) {
          let lnE_rho = 0;
          for (const hit of hits) {
            lnE_rho += this.calcTrialLogRatio(rho, true, hit.q);
          }
          // Non-hit co-active bins
          const nonHits = n - h;
          if (nonHits > 0) {
            lnE_rho += nonHits * Math.log(1 - rho);
          }
          mixtureE += Math.exp(lnE_rho);
        }
        mixtureE = mixtureE / RHO_GRID.length;
        sumEuv += mixtureE;
      }
    }

    const E_uv = sumEuv / totalCombinations;
    pairData.E = E_uv;
    pairData.lnE = Math.log(Math.max(1e-8, E_uv));
    pairData.allHits = allHits;
    return pairData;
  }

  /**
   * Ingest a single scarce action streaming.
   *
   * @param {object} action
   * @param {object|number} [options] Event-state options forwarded to
   *   getEventState, e.g. `{ nPop }` (fixed population N_pop). Lets a caller
   *   that never called getEventState directly still set N_pop on the first
   *   action instead of silently getting the default (17). Omit it to keep the
   *   event's current N_pop.
   */
  async ingestAction(action, options = {}) {
    const {
      eventId,
      accountId,
      tRelMs,
      serverTsMs = Date.now(),
      actionType,
      resourceId,
      sectionId,
    } = action;

    const state = this.getEventState(eventId, serverTsMs - tRelMs, options);
    state.accounts.add(accountId);

    const scarceActions = [
      'seatmap_view', 'seat_view', 'seat_hold',
      'checkout_start', 'payment_attempt', 'booking_attempt'
    ];
    if (!scarceActions.includes(actionType)) {
      return { skipped: true, reason: 'NOT_SCARCE_ACTION' };
    }

    const t = serverTsMs;
    const t0 = state.t0;
    const updatedAccounts = new Set([accountId]);

    // Discretize across all resolutions and scales
    for (const res of RESOLUTIONS) {
      const cell = this.resolveCell(res, resourceId, sectionId);

      for (const delta of SCALES_SEC) {
        const deltaMs = delta * 1000;
        const b = Math.floor((t - t0) / deltaMs);
        const resScaleKey = `${res}_${delta}`;

        if (!state.indexes.has(resScaleKey)) {
          state.indexes.set(resScaleKey, {
            bins: new Map(),
            cells: new Map(),
            firstActions: new Map(),
          });
        }

        const idx = state.indexes.get(resScaleKey);

        // Record active account in bin
        if (!idx.bins.has(b)) idx.bins.set(b, new Set());
        idx.bins.get(b).add(accountId);

        // Check if account already acted in bin
        const actionKey = `${b}:${accountId}`;
        if (!idx.firstActions.has(actionKey)) {
          idx.firstActions.set(actionKey, { cell, ts: t, actionType, resourceId });

          // Record cell in bin
          const cellKey = `${b}:${cell}`;
          if (!idx.cells.has(cellKey)) idx.cells.set(cellKey, new Set());
          idx.cells.get(cellKey).add(accountId);

          // Discover candidate pair hits: accounts that chose the same (bin, cell)
          const coAccounts = idx.cells.get(cellKey);
          for (const otherAcc of coAccounts) {
            if (otherAcc !== accountId) {
              const pKey = this.pairKey(accountId, otherAcc);
              if (!state.trackedPairs.has(pKey)) {
                // Initialize lazy pair tracking
                state.trackedPairs.set(pKey, {
                  u: accountId < otherAcc ? accountId : otherAcc,
                  v: accountId < otherAcc ? otherAcc : accountId,
                  trialsByScaleRes: new Map(),
                  lnE: 0,
                  E: 1.0,
                });
              }

              const pairData = state.trackedPairs.get(pKey);
              if (!pairData.trialsByScaleRes.has(resScaleKey)) {
                pairData.trialsByScaleRes.set(resScaleKey, { n: 0, h: 0, hits: [] });
              }

              const trialData = pairData.trialsByScaleRes.get(resScaleKey);
              trialData.n += 1;
              trialData.h += 1;

              // Compute leave-two-out crowd share
              const q = this.computeCrowdShare(state, res, delta, b, cell, accountId, otherAcc);
              trialData.hits.push({
                ts: t,
                tRelMs,
                cell,
                resourceId,
                q: Number(q.toFixed(4)),
                delta,
                res,
              });

              // Update pair evidence
              this.computePairEvidence(pairData);
              updatedAccounts.add(otherAcc);
            }
          }

          // Update existing tracked pairs that were co-active in this bin but chose different cells (Miss)
          for (const [, pairData] of state.trackedPairs.entries()) {
            if (pairData.u === accountId || pairData.v === accountId) {
              const otherAcc = pairData.u === accountId ? pairData.v : pairData.u;
              if (!coAccounts.has(otherAcc)) {
                // Check if otherAcc was also active in this bin
                const otherAction = idx.firstActions.get(`${b}:${otherAcc}`);
                if (otherAction) {
                  if (!pairData.trialsByScaleRes.has(resScaleKey)) {
                    pairData.trialsByScaleRes.set(resScaleKey, { n: 0, h: 0, hits: [] });
                  }
                  const trialData = pairData.trialsByScaleRes.get(resScaleKey);
                  trialData.n += 1;
                  this.computePairEvidence(pairData);
                  updatedAccounts.add(otherAcc);
                }
              }
            }
          }
        }
      }
    }

    // Aggregate to account-level E_u^coord(t) for acting account and affected partners
    let accResult = null;
    for (const accId of updatedAccounts) {
      const res = this.recalculateAccountEvidence(state, accId, t, tRelMs, actionType);
      if (accId === accountId) accResult = res;

      // Save to Redis for O(1) gate lookups if Redis is ready
      if (redis && redis.status === 'ready') {
        try {
          const redisKey = `E:${eventId}:${accId}`;
          await redis.set(
            redisKey,
            JSON.stringify({
              accountId: accId,
              eventId,
              lnE: res.lnECoord,
              ECoord: res.ECoord,
              level: res.enforcementLevel,
              isAlarm: res.isAlarm,
              reasons: res.reasons,
              topPairs: res.topPairs,
              updatedAt: Date.now(),
            }),
            'EX',
            3600 // 1 hour TTL
          );
        } catch (rErr) {
          // Non-blocking
        }
      }
    }

    return accResult || this.recalculateAccountEvidence(state, accountId, t, tRelMs, actionType);
  }

  /**
   * Compute Ville's martingale average E_u^coord(t)
   */
  recalculateAccountEvidence(state, accountId, currentTs, tRelMs, actionType) {
    // Fixed pre-sale population N_pop determined before streaming/detection phase:
    // E_u^coord(t) = 1 / (N_pop - 1) * sum_{v != u} E_uv(t)
    // For all accounts v not yet tracked/unobserved, E_uv(t) = 1.0 (excess = E_uv - 1 = 0.0).
    // Thus: E_u^coord(t) = 1 + (1 / (N_pop - 1)) * sum_{v in Tracked_u} (E_uv(t) - 1).
    const N_pop = Math.max(2, state.nPop || 17);
    let sumExcess = 0;
    const partnerPairs = [];

    for (const [, pair] of state.trackedPairs.entries()) {
      if (pair.u === accountId || pair.v === accountId) {
        const partnerId = pair.u === accountId ? pair.v : pair.u;
        // Exact pairwise difference (unclamped): retains negative offsets to preserve supermartingale under H0
        const excess = pair.E - 1;
        sumExcess += excess;

        if (pair.lnE > 0.5) {
          partnerPairs.push({
            partnerId,
            lnE: Number(pair.lnE.toFixed(3)),
            hitsCount: pair.allHits?.length || 0,
            topHits: (pair.allHits || []).slice(-3),
          });
        }
      }
    }

    partnerPairs.sort((a, b) => b.lnE - a.lnE);

    // Mathematically valid convex martingale mixture with constant weights 1 / (N_pop - 1):
    // E_u^coord(t) = 1 + (1 / (N_pop - 1)) * sum_{v} (E_uv - 1)
    // Equivalent to: (1 / (N_pop - 1)) * sum_{v != u} E_uv (untracked/unentered pairs have E = 1)
    const ECoord = Math.max(1e-8, 1 + (sumExcess / (N_pop - 1)));
    const lnECoord = Math.log(ECoord);

    const thresholdNats = Math.log(1 / this.alphaC); // ≈ 4.96 nats
    const hardThresholdNats = Math.log(1 / this.alphaHard); // ≈ 9.21 nats

    const isAlarm = lnECoord >= thresholdNats;

    // Check graduated harm enforcement
    let enforcementLevel = 'L0_ALLOW';
    const reasons = [];

    if (lnECoord >= hardThresholdNats) {
      enforcementLevel = 'L3_BLOCK';
      reasons.push(`EXTREME_COORDINATION (ln E = ${lnECoord.toFixed(2)} nats ≥ ${hardThresholdNats.toFixed(2)})`);
    } else if (isAlarm) {
      if (partnerPairs.length >= 3) {
        enforcementLevel = 'L2_RESTRICT';
        reasons.push(`COORDINATED_SCALPER_GROUP (${partnerPairs.length} coordinated partners, ln E = ${lnECoord.toFixed(2)} nats)`);
      } else {
        // Small group (e.g. friend pair) receives friction, not hard block
        enforcementLevel = 'L1_FRICTION';
        reasons.push(`EVIDENCE_ALARM_STEP_UP (ln E = ${lnECoord.toFixed(2)} nats)`);
      }
    } else {
      reasons.push('NORMAL_INDEPENDENT_BEHAVIOR');
    }

    const prevEvidence = state.accountEvidence.get(accountId);
    let tDet = prevEvidence?.tDet || null;
    if (isAlarm && !tDet) {
      tDet = currentTs;
    }

    const evidenceSummary = {
      accountId,
      eventId: state.eventId,
      nPop: N_pop,
      ECoord: Number(ECoord.toFixed(4)),
      lnECoord: Number(lnECoord.toFixed(4)),
      thresholdNats: Number(thresholdNats.toFixed(4)),
      isAlarm,
      tDet,
      enforcementLevel,
      reasons,
      topPairs: partnerPairs.slice(0, 5),
      tRelMs,
      actionType,
    };

    state.accountEvidence.set(accountId, evidenceSummary);
    return evidenceSummary;
  }

  /**
   * Fast O(1) Gate Check for reserveSeats / Checkout
   */
  async checkGate(eventId, accountId) {
    // 1. Try Redis cache
    if (redis && redis.status === 'ready') {
      try {
        const cached = await redis.get(`E:${eventId}:${accountId}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          return {
            allowed: parsed.level !== 'L3_BLOCK' && parsed.level !== 'L2_RESTRICT',
            enforcementLevel: parsed.level,
            lnE: parsed.lnE,
            isAlarm: parsed.isAlarm,
            reasons: parsed.reasons,
            fromCache: true,
          };
        }
      } catch {}
    }

    // 2. Fallback to in-memory state
    const state = this.eventStates.get(eventId);
    if (state && state.accountEvidence.has(accountId)) {
      const acc = state.accountEvidence.get(accountId);
      return {
        allowed: acc.enforcementLevel !== 'L3_BLOCK' && acc.enforcementLevel !== 'L2_RESTRICT',
        enforcementLevel: acc.enforcementLevel,
        lnE: acc.lnECoord,
        isAlarm: acc.isAlarm,
        reasons: acc.reasons,
        fromCache: false,
      };
    }

    // 3. Clean default for new accounts
    return {
      allowed: true,
      enforcementLevel: 'L0_ALLOW',
      lnE: 0.0,
      isAlarm: false,
      reasons: ['NO_EVIDENCE_RECORDED'],
      fromCache: false,
    };
  }

  /**
   * Snapshot current analysis for API and Dashboard
   */
  getAnalysisSnapshot(eventId) {
    const state = this.eventStates.get(eventId);
    if (!state) {
      return {
        success: true,
        eventId,
        accounts: [],
        coordinationEdges: [],
        evidenceRace: [],
        counterfactual: { crowdHotSeats: [], botGroup: [] },
        summary: { totalAccounts: 0, alarmedAccounts: 0, coordinatedPairs: 0 },
      };
    }

    const accounts = [];
    let alarmedCount = 0;

    for (const [accId, ev] of state.accountEvidence.entries()) {
      if (ev.isAlarm) alarmedCount++;
      accounts.push({
        id: accId,
        lnECoord: ev.lnECoord,
        ECoord: ev.ECoord,
        isAlarm: ev.isAlarm,
        tDet: ev.tDet,
        enforcementLevel: ev.enforcementLevel,
        status: ev.enforcementLevel === 'L3_BLOCK' ? 'BLOCKED' : (ev.isAlarm ? 'SUSPICIOUS' : 'LEGITIMATE'),
        reasons: ev.reasons.join(', '),
        topPairs: ev.topPairs,
      });
    }

    accounts.sort((a, b) => b.lnECoord - a.lnECoord);

    // Filter coordination edges with ln E >= display threshold (ln 20)
    const coordinationEdges = [];
    for (const [, pair] of state.trackedPairs.entries()) {
      if (pair.lnE >= this.displayThresholdNats) {
        coordinationEdges.push({
          u: pair.u,
          v: pair.v,
          lnE: Number(pair.lnE.toFixed(3)),
          hitsCount: pair.allHits?.length || 0,
          topHits: (pair.allHits || []).slice(0, 5),
        });
      }
    }

    coordinationEdges.sort((a, b) => b.lnE - a.lnE);

    return {
      success: true,
      eventId,
      summary: {
        totalAccounts: state.accounts.size,
        nPop: state.nPop || 17,
        alarmedAccounts: alarmedCount,
        coordinatedPairs: coordinationEdges.length,
        thresholdNats: Number(Math.log(1 / this.alphaC).toFixed(3)),
        hardThresholdNats: Number(Math.log(1 / this.alphaHard).toFixed(3)),
      },
      accounts,
      coordinationEdges,
    };
  }

  /**
   * Persist run snapshot into p2_* tables
   */
  async persistRun(runId, eventId) {
    const state = this.eventStates.get(eventId);
    if (!state) return;

    try {
      // 1. Persist pair evidence
      for (const [, pair] of state.trackedPairs.entries()) {
        if (pair.lnE > 0.1) {
          const totalTrials = Array.from(pair.trialsByScaleRes.values()).reduce((sum, t) => sum + t.n, 0);
          const totalHits = Array.from(pair.trialsByScaleRes.values()).reduce((sum, t) => sum + t.h, 0);
          await pool.query(
            `INSERT INTO p2_pair_evidence (
              run_id, event_id, account_u, account_v, n_trials, n_hits, ln_e, top_hits_json, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
            ON CONFLICT (run_id, event_id, account_u, account_v) DO UPDATE
            SET n_trials = EXCLUDED.n_trials, n_hits = EXCLUDED.n_hits, ln_e = EXCLUDED.ln_e, top_hits_json = EXCLUDED.top_hits_json`,
            [
              runId,
              eventId,
              pair.u,
              pair.v,
              totalTrials,
              totalHits,
              pair.lnE,
              JSON.stringify(pair.allHits?.slice(0, 10) || [])
            ]
          );
        }
      }

      // 2. Persist alarms
      for (const [accId, ev] of state.accountEvidence.entries()) {
        if (ev.isAlarm) {
          await pool.query(
            `INSERT INTO p2_alarms (
              run_id, event_id, account_id, t_det_ms, ln_e_coord, top_pairs_json, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
            [
              runId,
              eventId,
              accId,
              ev.tDet || Date.now(),
              ev.lnECoord,
              JSON.stringify(ev.topPairs || [])
            ]
          );
        }
      }
    } catch (err) {
      console.warn('Failed to persist PCCD run state:', err.message);
    }
  }
}

// Export singleton instance
export const pccdEngine = new PccdEngine();
export default pccdEngine;

/**
 * Popularity-Calibrated Coordination Detection (PCCD) Engine
 *
 * Streaming detector over scarce actions (seat views, holds, checkouts). For every
 * configuration kappa = (resolution, scale) with resolution in {seat, section} and
 * scale in {2, 10, 60, 300} s, two accounts that make their first action of a bin in the
 * same cell form a hit; co-active bins where they chose different cells are misses.
 *
 * This is a port of the reference implementation used in the evaluation
 * (PCCD_IEEE_Paper/code/pccd.py):
 *  1. Public-information null: predictable leave-two-out crowd shares over a 30-s and a
 *     10-s window, the follower's own revealed propensity, margin phi = 1.5.
 *  2. Betting-form likelihood ratios mixed over rho in {0.1, 0.3, 0.5, 0.8} and over the
 *     eight configurations; calibrated timing e-value at the 2-s scale only (h(1) = 1/2).
 *  3. Lazy pair tracking with exact backfill of earlier misses; untracked pairs count as 1,
 *     so the alarm threshold is 1/alpha + 1.
 *  4. Account evidence = (1 - omega) * fixed partner mixture + adaptive sleeve, a
 *     self-financing portfolio rebalanced at exact refreshes into the strongest single
 *     (partner, configuration, rho) processes.
 *  5. Graduated enforcement: L0 allow, L1 friction (small groups), L2 restrict, L3 block.
 *
 * The engine only sees action streams; it never reads labels.
 */

import { pool } from '../../config/database.js';
import redis from '../../config/redis.js';

export const SCALES_SEC = [2, 10, 60, 300];
export const RESOLUTIONS = ['seat', 'section'];
export const RHO_GRID = [0.1, 0.3, 0.5, 0.8];
export const DEFAULT_ALPHA = 0.01;    // alarm threshold ln(1/alpha + 1) = 4.62 nats
export const HARD_ALPHA = 1e-4;       // hard block threshold ln(1/alpha_h + 1) = 9.21 nats
export const HERDING_INFLATION_PHI = 1.5;
export const PSEUDOCOUNT_A = 0.5;
export const SCARCE_ACTIONS = new Set([
  'seatmap_view', 'seat_view', 'seat_hold', 'checkout_start', 'payment_attempt', 'booking_attempt',
]);

/** Mixture calibrator h(p) = int_0^1 k p^(k-1) dk (Vovk & Wang), with h(1) = 1/2. */
export const lagCalibrator = (p) => {
  if (p >= 1) return 0.5;
  const lp = Math.log(p);
  return (1 - p + p * lp) / (p * lp * lp);
};

const DEFAULTS = {
  alpha: DEFAULT_ALPHA,
  alphaHard: HARD_ALPHA,
  phi: HERDING_INFLATION_PHI,
  phiT: 1.5,
  window: 30,              // crowd window W (s)
  shortWindow: 10,         // short window W' (s) for public herding
  persistence: true,       // follower's own revealed propensity
  persistM: 2,
  pseudo: PSEUDOCOUNT_A,
  aMin: 60,                // bin eligibility: crowd actions in the window
  scales: SCALES_SEC,
  resolutions: RESOLUTIONS,
  rhoGrid: RHO_GRID,
  lagScales: [2],
  pMin: 1e-3,
  uniformQ: false,         // baseline B8: no popularity calibration
  scoreFloor: 0.5,         // refresh exact evidence above this (nats)
  sleeveFrac: 0.5,         // omega
  sleeveTop: 3,            // m_s
  sleeveEvery: 5,          // Delta_r (s)
  sleeveTrigger: 2.0,      // single-process evidence (nats) that arms a rebalance
  groupStrong: 20,         // pair evidence for group membership in the gate
  smallGroup: 3,
  hMin: 0.2,
  defaultSeats: 200,
  defaultSections: 8,
};

class Crowd {
  constructor(window, pseudo, nCells, prior) {
    this.window = window;
    this.pseudo = pseudo;
    this.nCells = nCells;
    this.prior = prior;       // function(cell) -> prior share
    this.q = [];
    this.head = 0;
    this.cell = new Map();
    this.acct = new Map();
    this.acctCell = new Map();
    this.total = 0;
  }

  static inc(map, k, d) {
    const v = (map.get(k) || 0) + d;
    if (v === 0) map.delete(k); else map.set(k, v);
  }

  expire(t) {
    while (this.head < this.q.length && this.q[this.head][0] < t - this.window) {
      const [, a, c] = this.q[this.head++];
      Crowd.inc(this.cell, c, -1);
      Crowd.inc(this.acct, a, -1);
      Crowd.inc(this.acctCell, `${a}|${c}`, -1);
      this.total -= 1;
    }
    if (this.head > 4096 && this.head * 2 > this.q.length) {
      this.q = this.q.slice(this.head);
      this.head = 0;
    }
  }

  add(t, a, c) {
    this.q.push([t, a, c]);
    Crowd.inc(this.cell, c, 1);
    Crowd.inc(this.acct, a, 1);
    Crowd.inc(this.acctCell, `${a}|${c}`, 1);
    this.total += 1;
  }

  /** Leave-two-out share of cell c, excluding accounts u and v. */
  share(c, u, v) {
    const S = (this.cell.get(c) || 0) - (this.acctCell.get(`${u}|${c}`) || 0) - (this.acctCell.get(`${v}|${c}`) || 0);
    const A = this.total - (this.acct.get(u) || 0) - (this.acct.get(v) || 0);
    const aC = this.pseudo * this.nCells;
    return (Math.max(S, 0) + aC * this.prior(c)) / (Math.max(A, 0) + aC);
  }
}

class PairCfg {
  constructor(nRho) {
    this.hitLn = new Array(nRho).fill(0);
    this.nHits = 0;
    this.nCoactive = 0;
    this.value = 1.0;
    this.hits = [];           // last hits, for explanations
  }
}

const getOrInit = (map, k, init) => {
  let v = map.get(k);
  if (v === undefined) { v = init(); map.set(k, v); }
  return v;
};

export class PccdEngine {
  constructor(options = {}) {
    this.cfg = { ...DEFAULTS, ...options };
    if (options.alphaC && !options.alpha) this.cfg.alpha = options.alphaC;   // legacy option name
    this.alpha = this.cfg.alpha;
    this.alphaHard = this.cfg.alphaHard;
    this.displayThresholdNats = options.displayThresholdNats || Math.log(20);
    this.thr = 1 / this.cfg.alpha + 1;              // lazy-tracking correction (+1)
    this.thrHard = 1 / this.cfg.alphaHard + 1;
    this.log1m = this.cfg.rhoGrid.map((r) => Math.log(1 - r));
    this.nRho = this.cfg.rhoGrid.length;
    this.configs = [];
    for (const r of this.cfg.resolutions) for (const d of this.cfg.scales) this.configs.push([r, d]);
    this.nCfg = this.configs.length;
    this.eventStates = new Map();
  }

  // ------------------------------------------------------------------ state
  /**
   * Initialise or retrieve the state of an event. options: { nPop, nSeats, nSections, prior }.
   * nPop is the size of the population fixed before the sale (partner weights 1/(nPop-1)).
   */
  getEventState(eventId, onSaleTimeMs = Date.now(), options = {}) {
    const opts = typeof options === 'number' ? { nPop: options } : (options || {});
    let st = this.eventStates.get(eventId);
    if (!st) {
      const nSeats = opts.nSeats || this.cfg.defaultSeats;
      const nSections = opts.nSections || this.cfg.defaultSections;
      const prior = opts.prior || {};
      const priorFor = (res, n) => (prior[res] ? (c) => prior[res][c] ?? 1 / n : () => 1 / n);
      st = {
        eventId,
        t0: onSaleTimeMs,
        nPop: Math.max(2, opts.nPop || 17),
        nCells: { seat: nSeats, section: nSections },
        accounts: new Set(),
        crowd: {
          seat: new Crowd(this.cfg.window, this.cfg.pseudo, nSeats, priorFor('seat', nSeats)),
          section: new Crowd(this.cfg.window, this.cfg.pseudo, nSections, priorFor('section', nSections)),
        },
        crowdShort: {
          seat: new Crowd(this.cfg.shortWindow, this.cfg.pseudo, nSeats, priorFor('seat', nSeats)),
          section: new Crowd(this.cfg.shortWindow, this.cfg.pseudo, nSections, priorFor('section', nSections)),
        },
        ownCell: { seat: new Map(), section: new Map() },
        ownTot: { seat: new Map(), section: new Map() },
        first: this.configs.map(() => new Map()),      // `${b}|${a}` -> [t, cell]
        cellIdx: this.configs.map(() => new Map()),    // `${b}|${cell}` -> [[a, t]]
        activeSet: this.configs.map(() => new Map()),  // a -> Set(bins)
        elig: this.configs.map(() => new Map()),       // b -> bool
        pairs: this.configs.map(() => new Map()),      // pairKey -> PairCfg
        pairCfgs: new Map(),                            // pairKey -> Set(ci)
        pairVal: new Map(),                             // pairKey -> E_bar
        partners: new Map(),                            // a -> Set(v)
        S: new Map(),                                   // account excess sum (weighted)
        slCash: new Map(), slHold: new Map(), slLast: new Map(), bestLn: new Map(),
        alarmT: new Map(), hardT: new Map(), score: new Map(),
        accountEvidence: new Map(),
        trackedPairs: new Map(),                        // compatibility view for dashboards/tests
        lastActivity: Date.now(),
      };
      this.eventStates.set(eventId, st);
    } else if (opts.nPop) {
      st.nPop = Math.max(2, opts.nPop);
    }
    return st;
  }

  resolveCell(resolution, resourceId, sectionId) {
    if (resolution === 'section') {
      return sectionId ? `sec_${sectionId}` : (resourceId ? `sec_${String(resourceId).split(/[-_]/)[0]}` : 'sec_general');
    }
    return resourceId ? `seat_${resourceId}` : (sectionId ? `seat_in_${sectionId}` : 'seat_general');
  }

  pairKey(u, v) {
    return u < v ? `${u}:${v}` : `${v}:${u}`;
  }

  splitKey(key) {
    const i = key.indexOf(':');
    return [key.slice(0, i), key.slice(i + 1)];
  }

  /** Orders pair keys as (min, max) tuples, numerically when ids are numeric. */
  compareKeys(k1, k2) {
    const cmp = (x, y) => {
      const nx = Number(x); const ny = Number(y);
      if (Number.isFinite(nx) && Number.isFinite(ny)) return nx - ny;
      return x < y ? -1 : (x > y ? 1 : 0);
    };
    const sort2 = ([a, b]) => (cmp(a, b) <= 0 ? [a, b] : [b, a]);
    const [a1, b1] = sort2(this.splitKey(k1));
    const [a2, b2] = sort2(this.splitKey(k2));
    return cmp(a1, a2) || cmp(b1, b2);
  }

  /** Betting-form log likelihood ratio of one trial (kept for tests and explanations). */
  calcTrialLogRatio(rho, isHit, q) {
    return isHit ? Math.log(1 + rho * ((1 - q) / q)) : Math.log(1 - rho);
  }

  // ------------------------------------------------------------ evidence
  cfgValue(pc) {
    const misses = pc.nCoactive - pc.nHits;
    let s = 0;
    for (let i = 0; i < this.nRho; i++) s += Math.exp(Math.min(700, pc.hitLn[i] + misses * this.log1m[i]));
    return s / this.nRho;
  }

  coactive(st, ci, u, v) {
    let bu = st.activeSet[ci].get(u) || new Set();
    let bv = st.activeSet[ci].get(v) || new Set();
    if (bu.size > bv.size) [bu, bv] = [bv, bu];
    const el = st.elig[ci];
    let n = 0;
    for (const b of bu) if (bv.has(b) && el.get(b)) n += 1;
    return n;
  }

  weight(st) {
    return 1 / (st.nPop - 1);
  }

  setPair(st, key, ci, pc) {
    const old = st.pairVal.has(key) ? st.pairVal.get(key) : 1.0;
    const cfgs = st.pairCfgs.get(key);
    let tot = 0;
    for (const cj of cfgs) tot += st.pairs[cj].get(key).value;
    const val = (tot + (this.nCfg - cfgs.size)) / this.nCfg;   // untracked configs count as 1
    st.pairVal.set(key, val);
    const d = val - old;
    if (d !== 0) {
      const [u, v] = this.splitKey(key);
      const w = this.weight(st);
      st.S.set(u, (st.S.get(u) || 0) + w * d);
      st.S.set(v, (st.S.get(v) || 0) + w * d);
    }
    this.updatePairView(st, key, val);
  }

  /** Compatibility view used by the dashboard, persistRun and older tests. */
  updatePairView(st, key, val) {
    const [u, v] = this.splitKey(key);
    const view = getOrInit(st.trackedPairs, key, () => ({ u, v, trialsByScaleRes: new Map(), allHits: [] }));
    view.E = val;
    view.lnE = Math.log(Math.max(1e-12, val));
    view.allHits = [];
    for (const ci of st.pairCfgs.get(key)) {
      const pc = st.pairs[ci].get(key);
      const [res, delta] = this.configs[ci];
      view.trialsByScaleRes.set(`${res}_${delta}`, { n: pc.nCoactive, h: pc.nHits, hits: pc.hits });
      view.allHits.push(...pc.hits);
    }
  }

  refresh(st, a) {
    const partners = st.partners.get(a);
    if (!partners) return;
    for (const v of partners) {
      const key = this.pairKey(a, v);
      const [ku, kv] = this.splitKey(key);
      for (const ci of st.pairCfgs.get(key)) {
        const pc = st.pairs[ci].get(key);
        const n = this.coactive(st, ci, ku, kv);
        if (n !== pc.nCoactive) {
          pc.nCoactive = n;
          pc.value = this.cfgValue(pc);
          this.setPair(st, key, ci, pc);
        }
      }
    }
  }

  assetLn(st, key, ci, i) {
    const pc = st.pairs[ci].get(key);
    return pc.hitLn[i] + (pc.nCoactive - pc.nHits) * this.log1m[i];
  }

  sleeve(st, a) {
    let v = st.slCash.has(a) ? st.slCash.get(a) : this.cfg.sleeveFrac;
    for (const [key, ci, i, sh] of st.slHold.get(a) || []) {
      v += sh * Math.exp(Math.min(700, this.assetLn(st, key, ci, i)));
    }
    return v;
  }

  /** Reinvest the sleeve at exact prices; call only right after refresh(a). */
  rebalance(st, a, t) {
    const V = this.sleeve(st, a);
    const cand = [];
    for (const v of st.partners.get(a) || []) {
      const key = this.pairKey(a, v);
      for (const ci of st.pairCfgs.get(key)) {
        for (let i = 0; i < this.nRho; i++) {
          const ln = this.assetLn(st, key, ci, i);
          if (ln > 0) cand.push([ln, key, ci, i]);
        }
      }
    }
    // highest evidence first; ties broken deterministically (pair key, configuration, rho),
    // the same order as the reference implementation
    cand.sort((x, y) => (y[0] - x[0]) || this.compareKeys(y[1], x[1]) || (y[2] - x[2]) || (y[3] - x[3]));
    const top = cand.slice(0, this.cfg.sleeveTop);
    if (top.length) {
      const share = V / top.length;
      st.slHold.set(a, top.map(([ln, key, ci, i]) => [key, ci, i, share / Math.exp(Math.min(700, ln))]));
      st.slCash.set(a, 0);
    } else {
      st.slHold.set(a, []);
      st.slCash.set(a, V);
    }
    st.slLast.set(a, t);
  }

  E(st, a) {
    const f = this.cfg.sleeveFrac;
    const mix = 1 + (st.S.get(a) || 0);
    if (f <= 0) return Math.max(1e-12, mix);
    return Math.max(1e-12, (1 - f) * mix + this.sleeve(st, a));
  }

  noteBest(st, key, pc) {
    if (this.cfg.sleeveFrac <= 0) return;
    let ln = -Infinity;
    for (let i = 0; i < this.nRho; i++) ln = Math.max(ln, pc.hitLn[i] + (pc.nCoactive - pc.nHits) * this.log1m[i]);
    for (const x of this.splitKey(key)) if (ln > (st.bestLn.get(x) || 0)) st.bestLn.set(x, ln);
  }

  qRaw(st, res, cell, a, y, t, crowd) {
    if (this.cfg.uniformQ) return 1 / st.nCells[res];
    let q = crowd.share(cell, a, y);
    if (this.cfg.shortWindow) {
      const cs = st.crowdShort[res];
      cs.expire(t);
      q = Math.max(q, cs.share(cell, a, y));
    }
    if (this.cfg.persistence) {
      const m = this.cfg.persistM;
      const own = ((st.ownCell[res].get(`${a}|${cell}`) || 0) + m * q) / ((st.ownTot[res].get(a) || 0) + m);
      q = Math.max(q, own);
    }
    return q;
  }

  hit(st, ci, res, delta, b, cell, a, t, y, ty, crowd) {
    const key = this.pairKey(a, y);
    const q = Math.min(0.999, Math.max(1e-6, this.cfg.phi * this.qRaw(st, res, cell, a, y, t, crowd)));
    let pc = st.pairs[ci].get(key);
    if (!pc) {
      pc = new PairCfg(this.nRho);
      st.pairs[ci].set(key, pc);
      getOrInit(st.pairCfgs, key, () => new Set()).add(ci);
      getOrInit(st.partners, a, () => new Set()).add(y);
      getOrInit(st.partners, y, () => new Set()).add(a);
    }
    let eLag = 1;
    if (this.cfg.lagScales.includes(delta)) {
      const L = Math.max(0, t - ty);
      const R = (b + 1) * delta - ty;
      const p = Math.max(this.cfg.pMin, Math.min(1, this.cfg.phiT * L / Math.max(R, 1e-9)));
      eLag = lagCalibrator(p);
    }
    const le = Math.log(eLag);
    for (let i = 0; i < this.nRho; i++) {
      const rho = this.cfg.rhoGrid[i];
      pc.hitLn[i] += Math.log(1 + rho * (1 - q) / q) + le;
    }
    pc.nHits += 1;
    pc.hits.push({ ts: Math.round((st.t0 + t * 1000)), tRelMs: Math.round(t * 1000), cell, q: Number(q.toFixed(4)), delta, res, eLag: Number(eLag.toFixed(3)) });
    if (pc.hits.length > 10) pc.hits.shift();
    const [ku, kv] = this.splitKey(key);
    pc.nCoactive = this.coactive(st, ci, ku, kv);     // exact backfill of earlier misses
    pc.value = this.cfgValue(pc);
    this.setPair(st, key, ci, pc);
    this.noteBest(st, key, pc);
  }

  groupOf(st, a) {
    const seen = new Set([a]);
    const stack = [a];
    while (stack.length) {
      const u = stack.pop();
      for (const v of st.partners.get(u) || []) {
        if (seen.has(v)) continue;
        if ((st.pairVal.get(this.pairKey(u, v)) || 1) >= this.cfg.groupStrong) {
          seen.add(v);
          stack.push(v);
        }
      }
    }
    return seen;
  }

  /** Exact check of account x at time t (seconds since t0); updates alarms and the summary. */
  check(st, x, t, harmFn = null) {
    const cfg = this.cfg;
    if (cfg.sleeveFrac > 0 && (st.bestLn.get(x) || 0) >= cfg.sleeveTrigger
        && t - (st.slLast.has(x) ? st.slLast.get(x) : -1e18) >= cfg.sleeveEvery) {
      this.refresh(st, x);
      this.rebalance(st, x, t);
      st.bestLn.set(x, 0);
    }
    let stat = this.E(st, x);
    if (stat > 1) {
      const lnStale = Math.log(stat);
      if (!(lnStale < cfg.scoreFloor && lnStale < Math.log(this.thr))) {
        this.refresh(st, x);
        stat = this.E(st, x);
        const ln = Math.log(Math.max(stat, 1e-12));
        if (ln > (st.score.get(x) || 0)) st.score.set(x, ln);
        if (stat >= this.thr && !st.alarmT.has(x)) st.alarmT.set(x, t);
        if (stat >= this.thrHard && !st.hardT.has(x)) st.hardT.set(x, t);
      }
    }
    return this.summarize(st, x, t, harmFn);
  }

  summarize(st, x, t, harmFn = null, actionType = null) {
    const lnE = Math.log(Math.max(1e-12, this.E(st, x)));
    const isAlarm = st.alarmT.has(x);
    const isHard = st.hardT.has(x);
    const thresholdNats = Math.log(this.thr);
    const hardThresholdNats = Math.log(this.thrHard);
    const partnerPairs = [];
    for (const v of st.partners.get(x) || []) {
      const key = this.pairKey(x, v);
      const val = st.pairVal.get(key) || 1;
      const ln = Math.log(Math.max(1e-12, val));
      if (ln > 0.5) {
        const view = st.trackedPairs.get(key);
        partnerPairs.push({ partnerId: v, lnE: Number(ln.toFixed(3)), hitsCount: view?.allHits.length || 0, topHits: (view?.allHits || []).slice(-3) });
      }
    }
    partnerPairs.sort((p1, p2) => p2.lnE - p1.lnE);

    let enforcementLevel = 'L0_ALLOW';
    const reasons = [];
    if (isAlarm) {
      const group = this.groupOf(st, x);
      const harm = harmFn ? harmFn(group) : 0;
      if (group.size <= this.cfg.smallGroup && harm < this.cfg.hMin) {
        enforcementLevel = 'L1_FRICTION';
        reasons.push(`EVIDENCE_ALARM_SMALL_GROUP (ln E = ${lnE.toFixed(2)} nats, group of ${group.size})`);
      } else if (isHard) {
        enforcementLevel = 'L3_BLOCK';
        reasons.push(`EXTREME_COORDINATION (ln E >= ${hardThresholdNats.toFixed(2)} nats)`);
      } else {
        enforcementLevel = 'L2_RESTRICT';
        reasons.push(`COORDINATED_GROUP (${group.size} accounts, ln E = ${lnE.toFixed(2)} nats)`);
      }
    } else {
      reasons.push('NORMAL_INDEPENDENT_BEHAVIOR');
    }
    const prev = st.accountEvidence.get(x);
    const summary = {
      accountId: x,
      eventId: st.eventId,
      nPop: st.nPop,
      ECoord: Number(Math.exp(lnE).toFixed(4)),
      lnECoord: Number(lnE.toFixed(4)),
      maxLnE: Number((st.score.get(x) || 0).toFixed(4)),
      thresholdNats: Number(thresholdNats.toFixed(4)),
      isAlarm,
      tDet: isAlarm ? Math.round(st.t0 + st.alarmT.get(x) * 1000) : null,
      enforcementLevel,
      reasons,
      topPairs: partnerPairs.slice(0, 5),
      tRelMs: Math.round(t * 1000),
      actionType: actionType || prev?.actionType || null,
    };
    st.accountEvidence.set(x, summary);
    return summary;
  }

  /**
   * Account evidence summary for account x (compatibility entry point).
   * currentTs is an epoch time in ms.
   */
  recalculateAccountEvidence(st, accountId, currentTs = Date.now(), tRelMs = null, actionType = null) {
    const t = tRelMs != null ? tRelMs / 1000 : (currentTs - st.t0) / 1000;
    return this.summarize(st, accountId, t, null, actionType);
  }

  // ------------------------------------------------------------ ingestion
  /**
   * Ingest one action. action: { eventId, accountId, serverTsMs, actionType, resourceId, sectionId }.
   * Returns the evidence summary of the acting account.
   */
  async ingestAction(action, options = {}) {
    const res = this.ingestSync(action, options);
    if (res && !res.skipped && options.writeCache !== false) await this.writeCache(action.eventId, res.touched);
    return res?.summary || res;
  }

  /** Synchronous core of ingestAction (no I/O). */
  ingestSync(action, options = {}) {
    const { eventId, accountId, actionType, resourceId, sectionId } = action;
    const serverTsMs = action.serverTsMs ?? Date.now();
    const st = this.getEventState(eventId, action.tRelMs != null ? serverTsMs - action.tRelMs : serverTsMs, options.stateOptions || {});
    st.lastActivity = Date.now();
    if (!SCARCE_ACTIONS.has(actionType)) return { skipped: true, reason: 'NOT_SCARCE_ACTION' };
    if (!resourceId && !sectionId) return { skipped: true, reason: 'NO_CELL' };
    st.accounts.add(accountId);

    const t = (serverTsMs - st.t0) / 1000;
    const a = accountId;
    const cells = { seat: this.resolveCell('seat', resourceId, sectionId), section: this.resolveCell('section', resourceId, sectionId) };
    const touched = new Set();

    for (let ci = 0; ci < this.nCfg; ci++) {
      const [res, delta] = this.configs[ci];
      const cell = cells[res];
      const b = Math.floor(t / delta);
      const k0 = `${b}|${a}`;
      if (st.first[ci].has(k0)) continue;
      const crowd = st.crowd[res];
      crowd.expire(t);
      if (!st.elig[ci].has(b)) st.elig[ci].set(b, crowd.total >= this.cfg.aMin);
      st.first[ci].set(k0, [t, cell]);
      getOrInit(st.activeSet[ci], a, () => new Set()).add(b);
      const list = getOrInit(st.cellIdx[ci], `${b}|${cell}`, () => []);
      if (st.elig[ci].get(b)) {
        for (const [y, ty] of list) {
          if (y === a) continue;
          this.hit(st, ci, res, delta, b, cell, a, t, y, ty, crowd);
          touched.add(y);
        }
      }
      list.push([a, t]);
    }
    // crowd windows and own counts are updated after the trials (predictability)
    for (const res of this.cfg.resolutions) {
      st.crowd[res].add(t, a, cells[res]);
      st.crowdShort[res].add(t, a, cells[res]);
      const k = `${a}|${cells[res]}`;
      st.ownCell[res].set(k, (st.ownCell[res].get(k) || 0) + 1);
      st.ownTot[res].set(a, (st.ownTot[res].get(a) || 0) + 1);
    }
    touched.add(a);
    const summaries = new Map();
    for (const x of touched) summaries.set(x, this.check(st, x, t, options.harmFn || null));
    const summary = summaries.get(a);
    summary.actionType = actionType;
    return { summary, touched: summaries };
  }

  async writeCache(eventId, summaries) {
    if (!(redis && redis.status === 'ready')) return;
    for (const [accId, s] of summaries) {
      try {
        await redis.set(`E:${eventId}:${accId}`, JSON.stringify({
          accountId: accId, eventId, lnE: s.lnECoord, ECoord: s.ECoord, level: s.enforcementLevel,
          isAlarm: s.isAlarm, reasons: s.reasons, topPairs: s.topPairs, updatedAt: Date.now(),
        }), 'EX', 3600);
      } catch { /* non-blocking */ }
    }
  }

  /** O(1) gate lookup used by reserveSeats. */
  async checkGate(eventId, accountId) {
    if (redis && redis.status === 'ready') {
      try {
        const cached = await redis.get(`E:${eventId}:${accountId}`);
        if (cached) {
          const p = JSON.parse(cached);
          return {
            allowed: p.level !== 'L3_BLOCK' && p.level !== 'L2_RESTRICT',
            enforcementLevel: p.level, lnE: p.lnE, isAlarm: p.isAlarm, reasons: p.reasons, fromCache: true,
          };
        }
      } catch { /* fall through */ }
    }
    const st = this.eventStates.get(eventId);
    if (st && st.accountEvidence.has(accountId)) {
      const acc = st.accountEvidence.get(accountId);
      return {
        allowed: acc.enforcementLevel !== 'L3_BLOCK' && acc.enforcementLevel !== 'L2_RESTRICT',
        enforcementLevel: acc.enforcementLevel, lnE: acc.lnECoord, isAlarm: acc.isAlarm, reasons: acc.reasons, fromCache: false,
      };
    }
    return { allowed: true, enforcementLevel: 'L0_ALLOW', lnE: 0.0, isAlarm: false, reasons: ['NO_EVIDENCE_RECORDED'], fromCache: false };
  }

  /** Drop event states idle for longer than maxIdleMs (memory bound for the live engine). */
  evictIdle(maxIdleMs = 6 * 3600 * 1000) {
    const now = Date.now();
    for (const [id, st] of this.eventStates) if (now - st.lastActivity > maxIdleMs) this.eventStates.delete(id);
  }

  // ------------------------------------------------------------ reporting
  getAnalysisSnapshot(eventId) {
    const st = this.eventStates.get(eventId);
    if (!st) {
      return {
        success: true, eventId, accounts: [], coordinationEdges: [], evidenceRace: [],
        counterfactual: { crowdHotSeats: [], botGroup: [] },
        summary: { totalAccounts: 0, alarmedAccounts: 0, coordinatedPairs: 0 },
      };
    }
    const accounts = [];
    let alarmed = 0;
    for (const [id, ev] of st.accountEvidence) {
      if (ev.isAlarm) alarmed += 1;
      accounts.push({
        id, lnECoord: ev.lnECoord, maxLnE: ev.maxLnE, ECoord: ev.ECoord, isAlarm: ev.isAlarm, tDet: ev.tDet,
        enforcementLevel: ev.enforcementLevel,
        status: ev.enforcementLevel === 'L3_BLOCK' ? 'BLOCKED' : (ev.isAlarm ? 'SUSPICIOUS' : 'LEGITIMATE'),
        reasons: ev.reasons.join(', '), topPairs: ev.topPairs,
      });
    }
    accounts.sort((x, y) => y.lnECoord - x.lnECoord);
    const coordinationEdges = [];
    for (const [, p] of st.trackedPairs) {
      if (p.lnE >= this.displayThresholdNats) {
        coordinationEdges.push({ u: p.u, v: p.v, lnE: Number(p.lnE.toFixed(3)), hitsCount: p.allHits.length, topHits: p.allHits.slice(0, 5) });
      }
    }
    coordinationEdges.sort((x, y) => y.lnE - x.lnE);
    return {
      success: true,
      eventId,
      summary: {
        totalAccounts: st.accounts.size,
        nPop: st.nPop,
        alarmedAccounts: alarmed,
        coordinatedPairs: coordinationEdges.length,
        thresholdNats: Number(Math.log(this.thr).toFixed(3)),
        hardThresholdNats: Number(Math.log(this.thrHard).toFixed(3)),
      },
      accounts,
      coordinationEdges,
    };
  }

  /** Persist pair evidence and alarms of an event into the p2_* tables. */
  async persistRun(runId, eventId) {
    const st = this.eventStates.get(eventId);
    if (!st) return;
    try {
      for (const [, p] of st.trackedPairs) {
        if (p.lnE <= 0.1) continue;
        let n = 0; let h = 0;
        for (const t of p.trialsByScaleRes.values()) { n += t.n; h += t.h; }
        await pool.query(
          `INSERT INTO p2_pair_evidence (run_id, event_id, account_u, account_v, n_trials, n_hits, ln_e, top_hits_json, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
           ON CONFLICT (run_id, event_id, account_u, account_v) DO UPDATE
           SET n_trials = EXCLUDED.n_trials, n_hits = EXCLUDED.n_hits, ln_e = EXCLUDED.ln_e, top_hits_json = EXCLUDED.top_hits_json`,
          [runId, eventId, p.u, p.v, n, h, p.lnE, JSON.stringify(p.allHits.slice(0, 10))]
        );
      }
      for (const [accId, ev] of st.accountEvidence) {
        if (!ev.isAlarm) continue;
        await pool.query(
          `INSERT INTO p2_alarms (run_id, event_id, account_id, t_det_ms, ln_e_coord, top_pairs_json, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
          [runId, eventId, accId, ev.tDet || Date.now(), ev.lnECoord, JSON.stringify(ev.topPairs || [])]
        );
      }
    } catch (err) {
      console.warn('Failed to persist PCCD run state:', err.message);
    }
  }
}

export const pccdEngine = new PccdEngine();
export default pccdEngine;

/**
 * @tanaybpatel/bot-detection
 *
 * Graph-based coordination detection and explainable intent scoring.
 *
 * Why this exists
 * ---------------
 * Per-IP rate limits miss distributed scalper rings, and naive graph density
 * flags a legitimate front-row crowd as "bots". Eventa models users and scarce
 * targets as a bipartite graph and combines **structural density** with
 * **temporal cohesion** into a single Intent Score. It then blends that score
 * with physical request signals (burst interval, velocity, shared-IP accounts)
 * into a transparent, thresholded risk score.
 *
 * This package contains the pure math (no database, no Redis) so it can be
 * unit-tested, reused, and cited independently of Eventa's persistence layer.
 * The streaming PCCD e-process lives in `src/modules/botDetection/PccdEngine.js`.
 *
 * @module @tanaybpatel/bot-detection
 */

/**
 * Build IP-anchored clusters from raw telemetry rows.
 *
 * Each IP hash becomes a cluster containing the distinct users, events, target
 * seats, edges, timestamps, and action types observed. The IP anchor is a cheap
 * proxy for shared infrastructure; the PCCD engine handles distributed botnets.
 *
 * @param {Array<{
 *   ip_hash?: string,
 *   user_id?: string,
 *   event_id?: string,
 *   action_type?: string,
 *   click_timestamp?: number|string,
 *   metadata?: string|Object,
 *   user_name?: string,
 *   user_email?: string,
 *   is_flagged_bot?: boolean,
 *   event_title?: string
 * }>} telemetry - Raw telemetry rows.
 * @returns {Object<string, {
 *   userIds: Set<string>,
 *   userDetails: Map<string, {id: string, name: string, email: string, isFlaggedBot: boolean}>,
 *   eventIds: Set<string>,
 *   eventTitles: Map<string, string>,
 *   targetSeats: Set<string>,
 *   edges: Array<Object>,
 *   timestamps: number[],
 *   actions: string[]
 * }>} Map keyed by IP hash.
 */
export function buildBipartiteGraph(telemetry) {
  const clusters = {};

  for (const row of telemetry) {
    const ipHash = row.ip_hash || 'unknown_ip';

    if (!clusters[ipHash]) {
      clusters[ipHash] = {
        userIds: new Set(),
        userDetails: new Map(),
        eventIds: new Set(),
        eventTitles: new Map(),
        targetSeats: new Set(),
        edges: [],
        timestamps: [],
        actions: [],
      };
    }

    const c = clusters[ipHash];
    const uid = row.user_id ? String(row.user_id) : null;
    const eid = row.event_id ? String(row.event_id) : null;

    if (uid) {
      c.userIds.add(uid);
      if (!c.userDetails.has(uid)) {
        c.userDetails.set(uid, {
          id: uid,
          name: row.user_name || `User ${uid.slice(0, 8)}`,
          email: row.user_email || 'unknown@eventa.test',
          isFlaggedBot: Boolean(row.is_flagged_bot),
        });
      }
    }

    if (eid) {
      c.eventIds.add(eid);
      c.eventTitles.set(eid, row.event_title || `Event ${eid.slice(0, 8)}`);
    }

    let seatLabel = null;
    if (row.metadata) {
      try {
        const meta = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
        if (meta.seat_number) {
          seatLabel = String(meta.seat_number);
          c.targetSeats.add(seatLabel);
        } else if (meta.target_seat) {
          seatLabel = String(meta.target_seat);
          c.targetSeats.add(seatLabel);
        }
      } catch {
        // Malformed metadata must never break detection.
      }
    }

    const targetNodeId = seatLabel ? `seat_${seatLabel}` : (eid || 'unknown_target');
    const targetNodeLabel = seatLabel ? `Seat ${seatLabel}` : (row.event_title || 'Event Target');

    c.edges.push({
      from: uid || ipHash,
      fromName: row.user_name || `User ${(uid || ipHash).slice(0, 8)}`,
      to: targetNodeId,
      toName: targetNodeLabel,
      timestamp: Number(row.click_timestamp),
      action: row.action_type || 'VIEW',
      eventId: eid,
      seatNumber: seatLabel,
    });

    const timestamp = Number(row.click_timestamp);
    if (timestamp) c.timestamps.push(timestamp);
    if (row.action_type) c.actions.push(row.action_type);
  }

  return clusters;
}

/**
 * Population variance of interaction timestamps (milliseconds).
 *
 * A bot ring acts in lockstep → tiny variance. A human crowd browses over
 * minutes → large variance. Returning a large sentinel for <2 samples avoids
 * falsely rewarding a single action with perfect cohesion.
 *
 * @param {number[]} timestamps - Unix timestamps in ms.
 * @returns {number} Variance σ², or `999999999` when fewer than 2 samples.
 */
export function calculateTemporalVariance(timestamps) {
  if (!timestamps || timestamps.length < 2) return 999999999;

  const mean = timestamps.reduce((a, b) => a + b, 0) / timestamps.length;
  const variance = timestamps.reduce((sum, t) => sum + Math.pow(t - mean, 2), 0) / timestamps.length;

  return variance;
}

/**
 * Synchronized Intent Score for a cluster.
 *
 * `S_is = (|E_sub| / (|V_user| × |V_ticket|)) × exp(-σ² / 5·10^8)`
 *
 * - **Density** (`edges / (users × targets)`) measures how completely a small
 *   set of accounts saturates a small set of scarce targets.
 * - **Temporal cohesion** (`exp(-σ² / 5·10^8)`) suppresses legitimate crowds:
 *   even a dense cluster is discounted if its actions are spread over minutes.
 *
 * The 5·10^8 calibration constant corresponds to roughly a 22-second standard
 * deviation; beyond that, behavior is treated as human-paced.
 *
 * Why this formulation: it is scale-free (a 2-user/1-target pair and a 20-user/
 * 10-target ring can both score high) and explainable (two named factors).
 *
 * @param {{ userIds: Set<string>, eventIds?: Set<string>, targetSeats?: Set<string>, edges: Array, timestamps: number[] }} cluster
 * @returns {number} Score clamped to [0, 1]. Zero for <2 users or no targets.
 */
export function calculateIntentScore(cluster) {
  const edgeCount = cluster.edges.length;
  const userCount = cluster.userIds.size;
  const targetCount = (cluster.targetSeats && cluster.targetSeats.size > 0)
    ? cluster.targetSeats.size
    : (cluster.eventIds ? cluster.eventIds.size : 1);

  if (userCount < 2 || targetCount === 0 || edgeCount === 0) {
    return 0;
  }

  // Graph density: edges / (users × targets)
  const graphDensity = edgeCount / (userCount * targetCount);

  // Temporal cohesion: e^(-σ² / 5*10^8) (calibrated for multi-session temporal windows)
  const variance = calculateTemporalVariance(cluster.timestamps);
  const normalizedVariance = variance / 5e8;
  const temporalCohesion = Math.exp(-normalizedVariance);

  const intentScore = graphDensity * temporalCohesion;
  return Number.isNaN(intentScore) ? 0 : Math.min(1.0, Math.max(0.0, intentScore));
}

/**
 * Scoring weights for the explainable multi-signal risk model.
 * Weights are additive and capped at 1.0; they intentionally favour graph
 * coordination and superhuman timing over raw request volume.
 */
export const RISK_WEIGHTS = Object.freeze({
  HIGH_SYNCHRONIZED_INTENT: 0.50,
  MODERATE_SYNCHRONIZED_INTENT: 0.30,
  SUPERHUMAN_BURST_RATE: 0.50,
  RAPID_AUTOMATION_RATE: 0.25,
  EXTREME_REQUEST_VELOCITY: 0.35,
  COORDINATED_BOTNET_CLUSTER: 0.25,
  COORDINATED_SCARCE_RESOURCE_TARGETING: 0.35,
  REPEATED_TARGET_FLOODING: 0.20,
  LIMITED_HISTORY: 0.10,
});

/**
 * Convert behavioral signals into an explainable risk decision.
 *
 * Why a weighted additive model: every point of risk is attributable to a named
 * signal, so an organizer can see *why* a booking was blocked. The decision is a
 * single configurable threshold (default 0.80) rather than an opaque score.
 *
 * @param {Object} signals - Output of Eventa's telemetry enrichment step.
 * @param {boolean} [signals.isHistoricallyFlagged]
 * @param {number} [signals.clusterIntentScore]
 * @param {number} [signals.burstRequestCount]
 * @param {number} [signals.minInterArrivalMs]
 * @param {number} [signals.requestVelocityPerSec]
 * @param {number} [signals.repeatedTargetRatio]
 * @param {number} [signals.sharedIpAccountCount]
 * @param {number} [signals.coTargetingGroupSize]
 * @param {number} [signals.limitedHistoryRisk]
 * @param {{ decisionThreshold?: number }} [options]
 * @returns {{
 *   allowed: boolean,
 *   isBot: boolean,
 *   riskScore: number,
 *   riskLevel: 'LOW'|'MODERATE'|'HIGH'|'CRITICAL',
 *   reasons: string[]
 * }}
 */
export function scoreRiskSignals(signals = {}, options = {}) {
  let riskScore = 0;
  const reasons = [];

  if (signals.isHistoricallyFlagged) {
    riskScore = 1.0;
    reasons.push('HISTORICALLY_FLAGGED_BOT_ACCOUNT');
  } else {
    // Feature 1: Synchronized Intent Score (Cluster Density + Temporal Synchronization)
    if (signals.clusterIntentScore >= 0.75) {
      riskScore += signals.clusterIntentScore * RISK_WEIGHTS.HIGH_SYNCHRONIZED_INTENT;
      reasons.push(`HIGH_SYNCHRONIZED_INTENT (S_is = ${signals.clusterIntentScore.toFixed(2)})`);
    } else if (signals.clusterIntentScore >= 0.50) {
      riskScore += signals.clusterIntentScore * RISK_WEIGHTS.MODERATE_SYNCHRONIZED_INTENT;
      reasons.push(`MODERATE_SYNCHRONIZED_INTENT (S_is = ${signals.clusterIntentScore.toFixed(2)})`);
    }

    // Feature 2: Superhuman Request Interval (< 40ms)
    if (signals.minInterArrivalMs < 40 && signals.burstRequestCount >= 8) {
      riskScore += RISK_WEIGHTS.SUPERHUMAN_BURST_RATE;
      reasons.push(`SUPERHUMAN_BURST_RATE (min interval: ${signals.minInterArrivalMs}ms < 40ms threshold)`);
    } else if (signals.minInterArrivalMs < 100 && signals.burstRequestCount >= 10) {
      riskScore += RISK_WEIGHTS.RAPID_AUTOMATION_RATE;
      reasons.push(`RAPID_AUTOMATION_RATE (interval: ${signals.minInterArrivalMs}ms)`);
    }

    // Feature 3: Extreme Physical Request Velocity (> 8 req/sec)
    if (signals.requestVelocityPerSec >= 8 && signals.burstRequestCount >= 8) {
      riskScore += RISK_WEIGHTS.EXTREME_REQUEST_VELOCITY;
      reasons.push(`EXTREME_REQUEST_VELOCITY (${signals.requestVelocityPerSec} req/s)`);
    }

    // Feature 4: Coordinated Multi-Account IP Cluster
    if (signals.sharedIpAccountCount >= 3 && signals.burstRequestCount >= 15) {
      riskScore += RISK_WEIGHTS.COORDINATED_BOTNET_CLUSTER;
      reasons.push(`COORDINATED_BOTNET_CLUSTER (${signals.sharedIpAccountCount} accounts active on single IP cluster)`);
    }

    // Feature 5: Coordinated Scarce Resource Co-Targeting (Bipartite Graph Signal)
    if (signals.coTargetingGroupSize >= 3 && signals.clusterIntentScore >= 0.70) {
      riskScore += RISK_WEIGHTS.COORDINATED_SCARCE_RESOURCE_TARGETING;
      reasons.push(`COORDINATED_SCARCE_RESOURCE_TARGETING (${signals.coTargetingGroupSize} accounts co-targeting scarce seats)`);
    }

    // Feature 6: Hyper-concentrated Event/Seat Flooding (> 80% focus on single target)
    if (signals.repeatedTargetRatio >= 0.80 && signals.burstRequestCount >= 8) {
      riskScore += RISK_WEIGHTS.REPEATED_TARGET_FLOODING;
      reasons.push(`REPEATED_TARGET_FLOODING (${Math.round(signals.repeatedTargetRatio * 100)}% requests on target event)`);
    }

    // Feature 7: Baseline for completely blank telemetry
    if (signals.burstRequestCount === 0) {
      riskScore += signals.limitedHistoryRisk || RISK_WEIGHTS.LIMITED_HISTORY;
    }
  }

  // Extract configurable decision threshold (default: 0.80)
  const decisionThreshold = options.decisionThreshold !== undefined
    ? Number(options.decisionThreshold)
    : 0.80;

  riskScore = Number(Math.min(1.0, riskScore).toFixed(4));
  const isBot = riskScore >= decisionThreshold;

  let riskLevel = 'LOW';
  if (riskScore >= 0.80) riskLevel = 'CRITICAL';
  else if (riskScore >= 0.50) riskLevel = 'HIGH';
  else if (riskScore >= 0.25) riskLevel = 'MODERATE';

  return {
    allowed: !isBot,
    isBot,
    riskScore,
    riskLevel,
    reasons: reasons.length > 0 ? reasons : ['NORMAL_HUMAN_INTERACTION_VELOCITY'],
  };
}

export default {
  RISK_WEIGHTS,
  buildBipartiteGraph,
  calculateTemporalVariance,
  calculateIntentScore,
  scoreRiskSignals,
};

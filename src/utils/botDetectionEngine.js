import { pool, transaction } from '../config/database.js';

/**
 * Fetch telemetry data from the last N minutes joined with real user and event metadata
 * @param {number} minutesBack - How many minutes back to look (default: 1440 = 24h)
 * @returns {Promise<Array>} Raw telemetry rows enriched with entity names
 */
export async function fetchRecentTelemetry(minutesBack = 1440) {
  const cutoffTime = Date.now() - (minutesBack * 60 * 1000);
  
  const query = `
    SELECT 
      t.id, 
      t.user_id, 
      t.event_id, 
      t.action_type, 
      t.click_timestamp, 
      t.ip_hash, 
      t.user_agent_hash,
      t.metadata,
      COALESCE(u.name, 'User ' || SUBSTRING(t.user_id::text, 1, 8)) AS user_name,
      COALESCE(u.email, 'unknown@eventa.test') AS user_email,
      u.is_flagged_bot,
      u.intent_score AS user_saved_intent,
      COALESCE(e.title, 'Event ' || SUBSTRING(t.event_id::text, 1, 8)) AS event_title
    FROM user_activity_telemetry t
    LEFT JOIN users u ON t.user_id = u.id
    LEFT JOIN events e ON t.event_id = e.id
    WHERE t.click_timestamp > $1
    ORDER BY t.click_timestamp DESC
  `;
  
  try {
    const result = await pool.query(query, [cutoffTime]);
    return result.rows;
  } catch (err) {
    console.error('Failed to fetch enriched telemetry:', err?.message);
    return [];
  }
}

/**
 * Build clusters from telemetry data
 * Groups interactions by IP hash (proxy for device/bot cluster behavior)
 * @param {Array} telemetry - Raw telemetry rows
 * @returns {Object} Map of clusters { ipHash => { userIds, userDetails, eventIds, eventTitles, targetSeats, edges, timestamps, actions } }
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
      } catch {}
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
 * Calculate temporal variance (σ²) of timestamps in milliseconds
 * @param {Array<number>} timestamps - Unix timestamps in ms
 * @returns {number} Variance (σ²)
 */
export function calculateTemporalVariance(timestamps) {
  if (!timestamps || timestamps.length < 2) return 999999999; // high variance if single or empty

  const mean = timestamps.reduce((a, b) => a + b, 0) / timestamps.length;
  const variance = timestamps.reduce((sum, t) => sum + Math.pow(t - mean, 2), 0) / timestamps.length;

  return variance;
}

/**
 * Calculate Synchronized Intent Score for a cluster
 * Formula: S_is = (|E_sub| / (|V_user| × |V_ticket|)) × e^(-σ²_time / 10^6)
 * 
 * @param {Object} cluster - Cluster data { userIds, eventIds, targetSeats, edges, timestamps }
 * @returns {number} Intent Score (0-1 range)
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
 * Multi-signal pre-booking behavioral risk evaluation.
 * Evaluates request frequency, burst interval, cluster intent score,
 * repeated event targeting, and historical signals.
 * 
 * @param {Object} context - { userId, eventId, seatIds, ipHash, userAgentHash }
 * @returns {Promise<Object>} { allowed: boolean, isBot: boolean, riskScore: number, riskLevel: string, signals: Object, reasons: Array }
 */
export async function evaluateBookingRisk(context, options = {}) {
  const { userId, eventId, seatIds = [], ipHash, userAgentHash } = context;

  const signals = {
    isHistoricallyFlagged: false,
    clusterIntentScore: 0,
    burstRequestCount: 0,
    minInterArrivalMs: 999999,
    avgInterArrivalMs: 999999,
    requestVelocityPerSec: 0,
    repeatedTargetRatio: 0,
    sharedIpAccountCount: 1,
    limitedHistoryRisk: 0,
  };

  try {
    // 1. Check user record directly from database or preloaded
    let u = context.preloadedUser;
    if (!u) {
      const userRes = await pool.query(
        `SELECT id, is_flagged_bot, intent_score, name, email, created_at FROM users WHERE id = $1`,
        [userId]
      );
      if (userRes.rows.length > 0) {
        u = userRes.rows[0];
      }
    }

    if (u && u.is_flagged_bot) {
      signals.isHistoricallyFlagged = true;
    }

    // 2. Fetch recent activity (last 5 minutes) for this user or IP
    let rows;
    if (context.preloadedTelemetry) {
      rows = context.preloadedTelemetry.filter(
        (r) => (r.user_id === userId || (r.ip_hash && r.ip_hash === ipHash)) &&
               Number(r.click_timestamp) > (Date.now() - 5 * 60 * 1000)
      ).sort((a, b) => Number(b.click_timestamp) - Number(a.click_timestamp));
    } else {
      const recentRes = await pool.query(
        `SELECT user_id, action_type, click_timestamp, event_id, ip_hash
         FROM user_activity_telemetry
         WHERE (user_id = $1 OR (ip_hash = $2 AND ip_hash IS NOT NULL))
           AND click_timestamp > $3
         ORDER BY click_timestamp DESC
         LIMIT 150`,
        [userId, ipHash, Date.now() - 5 * 60 * 1000]
      );
      rows = recentRes.rows;
    }

    signals.burstRequestCount = rows.length;

    // Check how many distinct user accounts are operating behind this shared IP
    const distinctUsersOnIp = new Set(rows.map(r => r.user_id).filter(Boolean));
    signals.sharedIpAccountCount = Math.max(1, distinctUsersOnIp.size);

    if (rows.length >= 2) {
      // Calculate inter-arrival times between consecutive actions
      const intervals = [];
      for (let i = 0; i < rows.length - 1; i++) {
        const diff = Math.abs(Number(rows[i].click_timestamp) - Number(rows[i + 1].click_timestamp));
        intervals.push(diff);
      }
      signals.minInterArrivalMs = intervals.length > 0 ? Math.min(...intervals) : 999999;
      signals.avgInterArrivalMs = intervals.length > 0 
        ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length)
        : 999999;

      const oldestTs = Math.min(...rows.map(r => Number(r.click_timestamp)));
      const newestTs = Math.max(...rows.map(r => Number(r.click_timestamp)));
      const windowSec = Math.max(0.5, (newestTs - oldestTs) / 1000);
      signals.requestVelocityPerSec = Number((rows.length / windowSec).toFixed(1));

      // Check target seats in user's telemetry
      const userSeats = new Set();
      for (const r of rows) {
        if (r.metadata) {
          try {
            const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
            if (meta.seat_number) userSeats.add(String(meta.seat_number));
            if (meta.target_seat) userSeats.add(String(meta.target_seat));
          } catch {}
        }
      }
      if (Array.isArray(seatIds)) {
        for (const s of seatIds) userSeats.add(String(s));
      }

      // 1. IP-level cluster intent score (for shared IP botnets)
      let clusterIntentScore = 0;
      if (distinctUsersOnIp.size >= 2) {
        const ipCluster = {
          userIds: distinctUsersOnIp,
          eventIds: new Set(rows.map((r) => r.event_id).filter(Boolean)),
          edges: rows.map((r) => ({ from: r.user_id, to: r.event_id })),
          timestamps: rows.map((r) => Number(r.click_timestamp)).filter(Boolean),
        };
        clusterIntentScore = calculateIntentScore(ipCluster);
      }

      // 2. Resource-level Bipartite Co-targeting Cluster (for stealth distributed bots targeting scarce seats)
      let resourceIntentScore = 0;
      let coTargetUsersCount = 1;
      let coTargetTelemetry = [];

      if (userSeats.size > 0 && context.preloadedTelemetry) {
        coTargetTelemetry = context.preloadedTelemetry.filter(r => {
          if (r.event_id !== eventId) return false;
          if (r.metadata) {
            try {
              const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
              const s = meta.seat_number || meta.target_seat;
              return s && userSeats.has(String(s));
            } catch {}
          }
          return false;
        });
      }

      if (coTargetTelemetry.length > 0) {
        const coUsers = new Set(coTargetTelemetry.map(r => r.user_id).filter(Boolean));
        coTargetUsersCount = coUsers.size;
        if (coUsers.size >= 2) {
          const resCluster = {
            userIds: coUsers,
            targetSeats: userSeats,
            edges: coTargetTelemetry.map(r => ({ from: r.user_id, to: r.event_id })),
            timestamps: coTargetTelemetry.map(r => Number(r.click_timestamp)).filter(Boolean),
          };
          resourceIntentScore = calculateIntentScore(resCluster);
        }
      }

      // Check repeated targeting of the exact same event
      const targetCount = rows.filter((r) => r.event_id === eventId).length;
      signals.repeatedTargetRatio = rows.length > 0 ? Number((targetCount / rows.length).toFixed(3)) : 0;

      signals.clusterIntentScore = Number(Math.max(clusterIntentScore, resourceIntentScore).toFixed(4));
      signals.coTargetingGroupSize = coTargetUsersCount;
    } else if (rows.length === 0) {
      signals.limitedHistoryRisk = 0.10;
    }

    // Explainable Multi-factor Risk Score Formulation:
    let riskScore = 0;
    const reasons = [];

    if (signals.isHistoricallyFlagged) {
      riskScore = 1.0;
      reasons.push('HISTORICALLY_FLAGGED_BOT_ACCOUNT');
    } else {
      // Feature 1: Synchronized Intent Score (Cluster Density + Temporal Synchronization)
      if (signals.clusterIntentScore >= 0.75) {
        riskScore += signals.clusterIntentScore * 0.50;
        reasons.push(`HIGH_SYNCHRONIZED_INTENT (S_is = ${signals.clusterIntentScore.toFixed(2)})`);
      } else if (signals.clusterIntentScore >= 0.50) {
        riskScore += signals.clusterIntentScore * 0.30;
        reasons.push(`MODERATE_SYNCHRONIZED_INTENT (S_is = ${signals.clusterIntentScore.toFixed(2)})`);
      }

      // Feature 2: Superhuman Request Interval (< 40ms)
      if (signals.minInterArrivalMs < 40 && signals.burstRequestCount >= 8) {
        riskScore += 0.50;
        reasons.push(`SUPERHUMAN_BURST_RATE (min interval: ${signals.minInterArrivalMs}ms < 40ms threshold)`);
      } else if (signals.minInterArrivalMs < 100 && signals.burstRequestCount >= 10) {
        riskScore += 0.25;
        reasons.push(`RAPID_AUTOMATION_RATE (interval: ${signals.minInterArrivalMs}ms)`);
      }

      // Feature 3: Extreme Physical Request Velocity (> 8 req/sec)
      if (signals.requestVelocityPerSec >= 8 && signals.burstRequestCount >= 8) {
        riskScore += 0.35;
        reasons.push(`EXTREME_REQUEST_VELOCITY (${signals.requestVelocityPerSec} req/s)`);
      }

      // Feature 4: Coordinated Multi-Account IP Cluster
      if (signals.sharedIpAccountCount >= 3 && signals.burstRequestCount >= 15) {
        riskScore += 0.25;
        reasons.push(`COORDINATED_BOTNET_CLUSTER (${signals.sharedIpAccountCount} accounts active on single IP cluster)`);
      }

      // Feature 5: Coordinated Scarce Resource Co-Targeting (Bipartite Graph Signal)
      if (signals.coTargetingGroupSize >= 3 && signals.clusterIntentScore >= 0.70) {
        riskScore += 0.35;
        reasons.push(`COORDINATED_SCARCE_RESOURCE_TARGETING (${signals.coTargetingGroupSize} accounts co-targeting scarce seats)`);
      }

      // Feature 6: Hyper-concentrated Event/Seat Flooding (> 80% focus on single target)
      if (signals.repeatedTargetRatio >= 0.80 && signals.burstRequestCount >= 8) {
        riskScore += 0.20;
        reasons.push(`REPEATED_TARGET_FLOODING (${Math.round(signals.repeatedTargetRatio * 100)}% requests on target event)`);
      }

      // Feature 7: Baseline for completely blank telemetry
      if (signals.burstRequestCount === 0) {
        riskScore += signals.limitedHistoryRisk;
      }
    }

    // Extract configurable decision threshold (default: 0.80)
    const decisionThreshold = options.decisionThreshold !== undefined ? Number(options.decisionThreshold) : 0.80;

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
      signals,
      reasons: reasons.length > 0 ? reasons : ['NORMAL_HUMAN_INTERACTION_VELOCITY'],
      evaluatedAt: Date.now(),
    };
  } catch (err) {
    console.error('evaluateBookingRisk error:', err?.message || err);
    return {
      allowed: true,
      isBot: false,
      riskScore: 0.05,
      riskLevel: 'LOW',
      signals,
      reasons: ['TELEMETRY_LOOKUP_DEGRADED'],
      evaluatedAt: Date.now(),
    };
  }
}

/**
 * Baseline 1: Simple Request-Rate Detector
 * Evaluates purely physical request frequency and minimum inter-arrival intervals.
 * Completely ignores graph topology, intent scores, and resource coordination.
 */
export async function evaluateRequestRateBaseline(context, options = {}) {
  const { userId, ipHash } = context;
  const rateThresholdPerSec = options.maxVelocity || 8.0;
  const minIntervalThresholdMs = options.minIntervalMs || 50;

  try {
    let rows;
    if (context.preloadedTelemetry) {
      rows = context.preloadedTelemetry.filter(
        (r) => (r.user_id === userId || (r.ip_hash && r.ip_hash === ipHash)) &&
               Number(r.click_timestamp) > (Date.now() - 5 * 60 * 1000)
      ).sort((a, b) => Number(b.click_timestamp) - Number(a.click_timestamp));
    } else {
      const recentRes = await pool.query(
        `SELECT click_timestamp 
         FROM user_activity_telemetry
         WHERE (user_id = $1 OR (ip_hash = $2 AND ip_hash IS NOT NULL))
           AND click_timestamp > $3
         ORDER BY click_timestamp DESC
         LIMIT 100`,
        [userId, ipHash, Date.now() - 5 * 60 * 1000]
      );
      rows = recentRes.rows;
    }

    if (rows.length < 2) {
      return { isBot: false, riskScore: 0.05, method: 'RATE_BASELINE', reason: 'Insufficient volume for rate trigger' };
    }

    const intervals = [];
    for (let i = 0; i < rows.length - 1; i++) {
      intervals.push(Math.abs(Number(rows[i].click_timestamp) - Number(rows[i + 1].click_timestamp)));
    }
    const minInterval = Math.min(...intervals);
    const windowSec = Math.max(0.5, (Number(rows[0].click_timestamp) - Number(rows[rows.length - 1].click_timestamp)) / 1000);
    const velocity = rows.length / windowSec;

    const triggeredRate = velocity >= rateThresholdPerSec || minInterval < minIntervalThresholdMs;
    const riskScore = triggeredRate ? 1.0 : Number(Math.min(0.75, (velocity / rateThresholdPerSec) * 0.5).toFixed(2));

    return {
      isBot: triggeredRate,
      riskScore,
      method: 'RATE_BASELINE',
      velocity,
      minInterval,
      reasons: triggeredRate ? [`EXCEEDED_RATE_THRESHOLD (${velocity.toFixed(1)} req/s, min ${minInterval}ms)`] : ['NORMAL_RATE'],
    };
  } catch (err) {
    return { isBot: false, riskScore: 0.0, method: 'RATE_BASELINE', error: err.message };
  }
}

/**
 * Baseline 2: Multi-Signal Non-Graph Detector
 * Evaluates rate + target concentration + historical flags,
 * but omits the bipartite graph topology and Synchronized Intent Score ($S_{is} = 0$).
 */
export async function evaluateNonGraphMultiSignalBaseline(context, options = {}) {
  const result = await evaluateBookingRisk(context, { ...options, decisionThreshold: options.decisionThreshold || 0.80 });
  
  // Re-score by setting clusterIntentScore to 0 and recomputing weights
  let nonGraphScore = 0;
  const reasons = [];

  if (result.signals.isHistoricallyFlagged) {
    nonGraphScore = 1.0;
    reasons.push('HISTORICALLY_FLAGGED_BOT');
  } else {
    // Only velocity and target concentration (no S_is and no coTargetingGroupSize)
    if (result.signals.minInterArrivalMs < 40 && result.signals.burstRequestCount >= 8) {
      nonGraphScore += 0.50;
      reasons.push('SUPERHUMAN_BURST_RATE');
    } else if (result.signals.minInterArrivalMs < 100 && result.signals.burstRequestCount >= 10) {
      nonGraphScore += 0.25;
      reasons.push('RAPID_AUTOMATION_RATE');
    }

    if (result.signals.requestVelocityPerSec >= 8 && result.signals.burstRequestCount >= 8) {
      nonGraphScore += 0.35;
      reasons.push('EXTREME_REQUEST_VELOCITY');
    }

    if (result.signals.repeatedTargetRatio >= 0.80 && result.signals.burstRequestCount >= 8) {
      nonGraphScore += 0.20;
      reasons.push('REPEATED_TARGET_FLOODING');
    }

    if (result.signals.burstRequestCount === 0) {
      nonGraphScore += 0.10;
    }
  }

  nonGraphScore = Number(Math.min(1.0, nonGraphScore).toFixed(4));
  const isBot = nonGraphScore >= (options.decisionThreshold || 0.80);

  return {
    isBot,
    riskScore: nonGraphScore,
    method: 'NON_GRAPH_MULTI_SIGNAL',
    reasons: reasons.length > 0 ? reasons : ['NORMAL_NON_GRAPH_SIGNALS'],
    signals: result.signals,
  };
}

/**
 * Ablation Study Evaluator: Evaluates specific signal slices
 * @param {Object} context - booking context
 * @param {'TEMPORAL_ONLY' | 'BEHAVIORAL_RATE_ONLY' | 'GRAPH_ONLY' | 'TEMPORAL_BEHAVIORAL' | 'FULL_PROPOSED'} mode
 * @param {Object} options - { decisionThreshold }
 */
export async function evaluateAblation(context, mode = 'FULL_PROPOSED', options = {}) {
  const full = await evaluateBookingRisk(context, options);
  const thresh = options.decisionThreshold || 0.80;

  if (mode === 'FULL_PROPOSED') {
    return { mode, isBot: full.isBot, riskScore: full.riskScore, reasons: full.reasons };
  }

  let score = 0;
  const reasons = [];

  switch (mode) {
    case 'TEMPORAL_ONLY': {
      // Only temporal variance and inter-arrival intervals
      if (full.signals.minInterArrivalMs < 40 && full.signals.burstRequestCount >= 5) {
        score = 0.90;
        reasons.push(`Superhuman timing (${full.signals.minInterArrivalMs}ms)`);
      } else if (full.signals.minInterArrivalMs < 150) {
        score = 0.50;
      }
      break;
    }
    case 'BEHAVIORAL_RATE_ONLY': {
      // Only request velocity, burst count, and repeated target ratio
      if (full.signals.requestVelocityPerSec > 8 || full.signals.burstRequestCount > 20) {
        score += 0.50;
        reasons.push('High volume/velocity');
      }
      if (full.signals.repeatedTargetRatio > 0.80) {
        score += 0.45;
        reasons.push('Target concentration');
      }
      break;
    }
    case 'GRAPH_ONLY': {
      // Only bipartite graph density and cluster intent score
      score = full.signals.clusterIntentScore;
      if (score >= 0.80) reasons.push(`High Graph Intent S_is (${score.toFixed(2)})`);
      break;
    }
    case 'TEMPORAL_BEHAVIORAL': {
      // Temporal + Rate (no graph topology)
      if (full.signals.minInterArrivalMs < 40) score += 0.50;
      if (full.signals.repeatedTargetRatio > 0.80) score += 0.40;
      if (full.signals.requestVelocityPerSec > 8) score += 0.30;
      break;
    }
    default:
      return full;
  }

  score = Number(Math.min(1.0, score).toFixed(4));
  return {
    mode,
    isBot: score >= thresh,
    riskScore: score,
    reasons,
    signals: full.signals,
  };
}

/**
 * Analyze behavioral graph and identify bot clusters across real telemetry
 * @param {string} eventId - Optional: filter by specific event ID
 * @param {number} minutesBack - How many minutes back to analyze (default: 1440 = 24 hours)
 * @returns {Promise<Object>} Rich behavioral analysis including bipartite graph and explainable table
 */
export async function analyzeBehavioralGraph(eventId = null, minutesBack = 1440) {
  const telemetry = await fetchRecentTelemetry(minutesBack);

  if (telemetry.length === 0) {
    return {
      clusters: [],
      flaggedUsers: [],
      totalAnalyzed: 0,
      bipartite: { users: [], targets: [], edges: [] },
      userActivityTable: [],
    };
  }

  let filtered = telemetry;
  if (eventId) {
    filtered = telemetry.filter((row) => row.event_id === eventId);
  }

  const clusters = buildBipartiteGraph(filtered);
  const analysisResults = [];
  const flaggedUsers = new Set();
  const allBipartiteEdges = [];
  const allBipartiteUsers = new Map();
  const allBipartiteTargets = new Map();

  for (const [ipHash, cluster] of Object.entries(clusters)) {
    const intentScore = calculateIntentScore(cluster);
    const variance = calculateTemporalVariance(cluster.timestamps);
    
    // Calculate cluster intervals
    const sortedTs = [...cluster.timestamps].sort((a, b) => a - b);
    const intervals = [];
    for (let i = 0; i < sortedTs.length - 1; i++) {
      intervals.push(sortedTs[i + 1] - sortedTs[i]);
    }
    const minIntervalMs = intervals.length > 0 ? Math.min(...intervals) : 999999;
    const avgIntervalMs = intervals.length > 0 
      ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) 
      : 999999;

    const windowSec = sortedTs.length > 1 ? Math.max(0.5, (sortedTs[sortedTs.length - 1] - sortedTs[0]) / 1000) : 1;
    const velocityPerSec = Number((cluster.edges.length / windowSec).toFixed(1));

    const isBot = intentScore >= 0.80 || (cluster.userIds.size >= 2 && minIntervalMs < 40 && cluster.edges.length > 15);

    const clusterReasons = [];
    if (intentScore >= 0.80) clusterReasons.push(`High Intent Score (S_is = ${intentScore.toFixed(3)})`);
    if (minIntervalMs < 40) clusterReasons.push(`Superhuman Burst Rate (${minIntervalMs}ms inter-arrival)`);
    if (cluster.userIds.size >= 2) clusterReasons.push(`Shared IP Coordinated Group (${cluster.userIds.size} accounts)`);
    if (cluster.targetSeats.size > 0) clusterReasons.push(`Targeted Seat Harvesting (${cluster.targetSeats.size} VIP seats)`);

    const userList = Array.from(cluster.userDetails.values());
    const eventList = Array.from(cluster.eventTitles.values());

    analysisResults.push({
      ipHash,
      intentScore: Number(intentScore.toFixed(6)),
      userCount: cluster.userIds.size,
      eventCount: cluster.eventIds.size,
      edgeCount: cluster.edges.length,
      isBot,
      classification: isBot ? 'BOT_CLUSTER' : 'NORMAL',
      minIntervalMs,
      avgIntervalMs,
      velocityPerSec,
      temporalVariance: Math.round(variance),
      users: Array.from(cluster.userIds),
      userDetails: userList,
      eventTitles: eventList,
      targetSeats: Array.from(cluster.targetSeats),
      contributingSignals: clusterReasons.length > 0 ? clusterReasons : ['Normal human browsing velocity and spread'],
    });

    if (isBot) {
      cluster.userIds.forEach((uid) => flaggedUsers.add(uid));
    }

    // Build bipartite nodes from real data
    cluster.userDetails.forEach((u, uid) => {
      const userIsBot = isBot || u.isFlaggedBot;
      const userScore = intentScore;
      allBipartiteUsers.set(uid, {
        id: uid,
        name: u.name,
        email: u.email,
        score: userScore,
        type: userIsBot ? 'bot' : 'human',
        riskLevel: userIsBot ? 'CRITICAL' : 'LOW',
        linkedTickets: cluster.edges.length,
        ipHash: ipHash.slice(0, 10),
        stats: {
          actionsCount: cluster.edges.filter(e => e.from === uid).length,
          minIntervalMs,
          velocityPerSec,
        },
        reasons: clusterReasons,
      });
    });

    // Populate target nodes
    cluster.edges.forEach((edge) => {
      if (!allBipartiteTargets.has(edge.to)) {
        allBipartiteTargets.set(edge.to, {
          id: edge.to,
          label: edge.toName,
          type: edge.seatNumber ? 'seat' : 'event',
          targetName: edge.toName,
        });
      }

      allBipartiteEdges.push({
        from: edge.from,
        fromName: edge.fromName,
        to: edge.to,
        toName: edge.toName,
        timestamp: edge.timestamp,
        action: edge.action,
        isSuspicious: isBot,
      });
    });
  }

  analysisResults.sort((a, b) => b.intentScore - a.intentScore);

  // Update DB for identified bot clusters
  if (flaggedUsers.size > 0) {
    try {
      await transaction(async (client) => {
        for (const result of analysisResults) {
          if (result.isBot && result.users.length > 0) {
            await client.query(
              `UPDATE users 
               SET is_flagged_bot = true, intent_score = $1 
               WHERE id = ANY($2)`,
              [result.intentScore, result.users]
            );
            await client.query(
              `UPDATE bookings 
               SET intent_score_at_booking = $1 
               WHERE user_id = ANY($2)`,
              [result.intentScore, result.users]
            );
          }
        }
      });
    } catch (err) {
      console.error('Failed to update DB with bot detection results:', err?.message || err);
    }
  }

  // Build the "Bot Detection Demo" table rows
  const userActivityTable = [];
  for (const user of allBipartiteUsers.values()) {
    const isSuspicious = user.type === 'bot';
    const actionsCount = user.stats?.actionsCount || 1;
    const velocity = user.stats?.velocityPerSec || 0.5;
    const minInterval = user.stats?.minIntervalMs || 2500;

    let activitySummary;
    if (isSuspicious) {
      activitySummary = `${actionsCount} rapid requests (burst velocity: ${velocity}/sec, min interval: ${minInterval}ms)`;
    } else {
      activitySummary = `${actionsCount} normal requests (paced inter-arrival: ~${minInterval}ms)`;
    }

    userActivityTable.push({
      id: user.id,
      name: user.name,
      email: user.email,
      activity: activitySummary,
      riskScore: Number(user.score.toFixed(3)),
      riskLevel: user.riskLevel,
      status: isSuspicious ? 'BLOCKED' : 'LEGITIMATE',
      reasons: user.reasons.length > 0 ? user.reasons.join(', ') : 'Normal browsing/booking velocity',
      rawSignals: {
        actionsCount,
        minIntervalMs: minInterval,
        velocityPerSec: velocity,
        ipHash: user.ipHash,
      },
    });
  }

  userActivityTable.sort((a, b) => b.riskScore - a.riskScore);

  return {
    clusters: analysisResults,
    flaggedUsers: Array.from(flaggedUsers),
    totalAnalyzed: filtered.length,
    bipartite: {
      users: Array.from(allBipartiteUsers.values()),
      targets: Array.from(allBipartiteTargets.values()),
      edges: allBipartiteEdges,
    },
    userActivityTable,
  };
}

export default {
  analyzeBehavioralGraph,
  calculateIntentScore,
  buildBipartiteGraph,
  calculateTemporalVariance,
  evaluateBookingRisk,
  evaluateRequestRateBaseline,
  evaluateNonGraphMultiSignalBaseline,
  evaluateAblation,
  fetchRecentTelemetry,
};


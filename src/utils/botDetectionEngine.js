/**
 * Bot Detection Engine
 * Implements Synchronized Intent Score formula for identifying bot clusters
 * Formula: S_is = (|E_sub| / (|V_user| × |V_ticket|)) × e^(-σ²_time)
 */

import { pool, transaction } from '../config/database.js';

/**
 * Fetch telemetry data from the last N minutes
 * @param {number} minutesBack - How many minutes back to look (default: 10)
 * @returns {Promise<Array>} Raw telemetry rows
 */
export async function fetchRecentTelemetry(minutesBack = 10) {
  // Get timestamp from N minutes ago (in milliseconds)
  const cutoffTime = Date.now() - (minutesBack * 60 * 1000);
  
  const query = `
    SELECT id, user_id, event_id, action_type, click_timestamp, ip_hash, user_agent_hash
    FROM user_activity_telemetry
    WHERE click_timestamp > $1
    ORDER BY click_timestamp DESC
  `;
  
  try {
    const result = await pool.query(query, [cutoffTime]);
    return result.rows;
  } catch (err) {
    console.error('Failed to fetch telemetry:', err?.message);
    return [];
  }
}

/**
 * Build clusters from telemetry data
 * Groups interactions by IP hash (proxy for device/bot behavior)
 * @param {Array} telemetry - Raw telemetry rows
 * @returns {Object} Map of clusters { ipHash => { users, events, edges } }
 */
export function buildBipartiteGraph(telemetry) {
  const clusters = {};

  for (const row of telemetry) {
    const ipHash = row.ip_hash;

    if (!clusters[ipHash]) {
      clusters[ipHash] = {
        userIds: new Set(),
        eventIds: new Set(),
        edges: [],
        timestamps: [],
      };
    }

    clusters[ipHash].userIds.add(row.user_id);
    clusters[ipHash].eventIds.add(row.event_id);
    clusters[ipHash].edges.push(row.user_id + ':' + row.event_id);
    // click_timestamp is already in milliseconds as a bigint/number, use directly
    const timestamp = Number(row.click_timestamp);
    clusters[ipHash].timestamps.push(timestamp);
  }

  return clusters;
}

/**
 * Calculate temporal variance (σ²) of timestamps in milliseconds
 * @param {Array<number>} timestamps - Unix timestamps in ms
 * @returns {number} Variance (σ²)
 */
export function calculateTemporalVariance(timestamps) {
  if (timestamps.length === 0) return 0;

  // Mean
  const mean = timestamps.reduce((a, b) => a + b, 0) / timestamps.length;

  // Variance
  const variance = timestamps.reduce((sum, t) => {
    return sum + Math.pow(t - mean, 2);
  }, 0) / timestamps.length;

  return variance;
}

/**
 * Calculate Synchronized Intent Score for a cluster
 * Formula: S_is = (|E_sub| / (|V_user| × |V_ticket|)) × e^(-σ²_time)
 * 
 * Higher score = more synchronized/bot-like behavior
 * Normal users: score < 0.2
 * Bot clusters: score > 0.8
 * 
 * @param {Object} cluster - Cluster data { userIds, eventIds, edges, timestamps }
 * @returns {number} Intent Score (0-1 range, approximately)
 */
export function calculateIntentScore(cluster) {
  const edgeCount = cluster.edges.length; // |E_sub|
  const userCount = cluster.userIds.size; // |V_user|
  const eventCount = cluster.eventIds.size; // |V_ticket|

  if (userCount === 0 || eventCount === 0 || edgeCount === 0) {
    return 0;
  }

  // Graph density: edges / (users × events)
  const graphDensity = edgeCount / (userCount * eventCount);

  // Temporal cohesion: e^(-σ²)
  // Lower variance = higher e^(-σ²) = more synchronized
  const variance = calculateTemporalVariance(cluster.timestamps);
  
  // Normalize variance by dividing by 1e6 (convert ms² to more reasonable scale)
  const normalizedVariance = variance / 1e6;
  const temporalCohesion = Math.exp(-normalizedVariance);

  // Combined score
  let intentScore = graphDensity * temporalCohesion;

  return Number.isNaN(intentScore) ? 0 : intentScore;
}

/**
 * Analyze behavioral graph and identify bot clusters
 * @param {string} eventId - Optional: filter by specific event ID
 * @param {number} minutesBack - How many minutes back to analyze (default: 1440 = 24 hours for comprehensive analysis)
 * @returns {Promise<Object>} { clusters: Array, flaggedUsers: Array }
 */
export async function analyzeBehavioralGraph(eventId = null, minutesBack = 1440) {
  // Fetch recent telemetry
  const telemetry = await fetchRecentTelemetry(minutesBack);

  if (telemetry.length === 0) {
    return { clusters: [], flaggedUsers: [], totalAnalyzed: 0 };
  }

  // Filter by event if specified
  let filtered = telemetry;
  if (eventId) {
    filtered = telemetry.filter(row => row.event_id === eventId);
  }

  // Build bipartite graph
  const clusters = buildBipartiteGraph(filtered);

  // Calculate scores and identify bots
  const analysisResults = [];
  const flaggedUsers = new Set();

  for (const [ipHash, cluster] of Object.entries(clusters)) {
    const intentScore = calculateIntentScore(cluster);

    analysisResults.push({
      ipHash,
      intentScore,
      userCount: cluster.userIds.size,
      eventCount: cluster.eventIds.size,
      edgeCount: cluster.edges.length,
      isBot: intentScore > 0.8,
      users: Array.from(cluster.userIds),
    });

    // Flag users in bot clusters
    if (intentScore > 0.8) {
      cluster.userIds.forEach(uid => flaggedUsers.add(uid));
    }
  }

  // Sort by score descending
  analysisResults.sort((a, b) => b.intentScore - a.intentScore);

  // Update DB for identified bot clusters
  if (flaggedUsers.size > 0) {
    try {
      await transaction(async (client) => {
        for (const result of analysisResults) {
          if (result.isBot && result.users.length > 0) {
            // Ensure columns exist, though normally they would be created via migrations.
            // Using a simple try-catch around ALTER TABLE is robust for research grade prototypes if needed,
            // but we'll assume the schema is correctly managed or will be.
            
            // 1. Update users table
            await client.query(
              `UPDATE users 
               SET is_flagged_bot = true, intent_score = $1 
               WHERE id = ANY($2)`,
              [result.intentScore, result.users]
            );
            
            // 2. Update bookings table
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

  return {
    clusters: analysisResults,
    flaggedUsers: Array.from(flaggedUsers),
    totalAnalyzed: filtered.length,
  };
}

export default { analyzeBehavioralGraph, calculateIntentScore, buildBipartiteGraph };

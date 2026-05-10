/**
 * Research Analysis Routes
 * Provides endpoints for demonstrating research pillars
 */

import express from 'express';
import { analyzeBehavioralGraph } from '../../utils/botDetectionEngine.js';

const researchRoutes = express.Router();

/**
 * GET /api/admin/research/bot-analysis
 * Run bot detection analysis on recent telemetry
 * Returns list of flagged users and their Intent Scores
 */
researchRoutes.get('/bot-analysis', async (req, res) => {
  try {
    const { eventId } = req.query; // Optional: filter by event
    
    // Run behavioral graph analysis
    const result = await analyzeBehavioralGraph(eventId || null);

    // Extract bot clusters
    const botClusters = result.clusters.filter(c => c.isBot);

    return res.json({
      success: true,
      timestamp: new Date().toISOString(),
      analysis: {
        totalAnalyzed: result.totalAnalyzed,
        clusterCount: result.clusters.length,
        botClustersDetected: botClusters.length,
        flaggedUserCount: result.flaggedUsers.length,
      },
      clusters: result.clusters.map(c => ({
        ipHash: c.ipHash,
        intentScore: Number(c.intentScore.toFixed(6)),
        classification: c.isBot ? 'BOT_CLUSTER' : 'NORMAL',
        users: c.users,
        userCount: c.userCount,
        eventCount: c.eventCount,
        edgeCount: c.edgeCount,
      })),
      flaggedUsers: result.flaggedUsers,
    });
  } catch (err) {
    console.error('Bot analysis failed:', err?.message || err);
    return res.status(500).json({
      success: false,
      error: 'Bot analysis failed',
      message: err?.message || 'Unknown error',
    });
  }
});

export default researchRoutes;

import * as homeService from './service.js';

export const getPersonalized = async (req, res, next) => {
  try {
    const recommendations = await homeService.getPersonalizedRecommendations(req.user.id);
    
    res.json({
      success: true,
      data: { recommendations },
    });
  } catch (error) {
    next(error);
  }
};

export const getTrending = async (req, res, next) => {
  try {
    const { limit = 20 } = req.query;
    
    const events = await homeService.getTrendingEvents(parseInt(limit), req.user?.city);
    
    res.json({
      success: true,
      data: { events },
    });
  } catch (error) {
    next(error);
  }
};

export const getNearby = async (req, res, next) => {
  try {
    const { city, limit = 20 } = req.query;
    
    const userCity = city || req.user?.city;
    
    if (!userCity) {
      return res.json({
        success: true,
        data: { events: [], message: 'City not specified' },
      });
    }
    
    const events = await homeService.getNearbyEvents(userCity, parseInt(limit));
    
    res.json({
      success: true,
      data: { events },
    });
  } catch (error) {
    next(error);
  }
};

export const getByCategory = async (req, res, next) => {
  try {
    const { slug } = req.params;
    const { limit = 20, city } = req.query;
    
    const events = await homeService.getEventsByCategory(
      slug,
      parseInt(limit),
      city || req.user?.city
    );
    
    res.json({
      success: true,
      data: { events },
    });
  } catch (error) {
    next(error);
  }
};

// Research Pillar 4: Track micro-interactions (hover, click, etc.)
export const trackInteraction = async (req, res, next) => {
  try {
    const { eventId, actionType, timestamp } = req.body;
    const userId = req.user?.id || 'anonymous';

    // Compute interaction strength
    const strengthMap = { HOVER: 0.2, CLICK: 0.5, BOOKMARK: 0.8, SHARE: 0.9 };
    const interactionStrength = strengthMap[actionType] || 0.1;

    console.log(`[TELEMETRY] User=${userId} Event=${eventId} Action=${actionType} Strength=${interactionStrength}`);

    // Fire-and-forget: log to user_activity_telemetry if table exists
    try {
      const { pool } = await import('../../config/database.js');
      await pool.query(
        `INSERT INTO user_activity_telemetry (user_id, event_id, action_type, interaction_strength, created_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT DO NOTHING`,
        [userId, eventId, actionType, interactionStrength]
      );
    } catch (dbErr) {
      // Table may not exist yet — silently log
      console.warn('[TELEMETRY] DB write skipped:', dbErr.message);
    }

    res.json({
      success: true,
      tracked: true,
      interactionStrength,
      actionType,
    });
  } catch (error) {
    next(error);
  }
};

import * as searchService from './service.js';

export const searchEvents = async (req, res, next) => {
  try {
    const rawQuery = req.query.q || req.query.query || '';
    const q = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    const { city, category, limit = 20, offset = 0 } = req.query;
    const userId = req.user?.id || null;
    const sessionId = req.sessionId || req.headers['x-session-id'] || req.query.sessionId || null;
    
    const results = await searchService.searchEvents({
      query: q,
      q,
      city,
      category,
      limit: parseInt(limit),
      offset: parseInt(offset),
    }, {
      userId,
      sessionId,
    });
    
    res.json({
      success: true,
      data: results,
    });
  } catch (error) {
    next(error);
  }
};

export const getSuggestions = async (req, res, next) => {
  try {
    const { q } = req.query;
    
    const suggestions = await searchService.getAutocompleteSuggestions(q);
    
    res.json({
      success: true,
      data: { suggestions },
    });
  } catch (error) {
    next(error);
  }
};

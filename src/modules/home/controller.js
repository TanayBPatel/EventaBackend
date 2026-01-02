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

import { pool } from '../../config/database.js';
import { getCache, setCache } from '../../config/redis.js';

export const getPersonalizedRecommendations = async (userId) => {
  // Try cache first
  const cacheKey = `recommendations:${userId}`;
  const cached = await getCache(cacheKey);
  if (cached) return cached;
  
  // Get user's city and preferences
  const userResult = await pool.query(
    `SELECT ci.id as city_id, u.preferences 
     FROM users u 
     LEFT JOIN cities ci ON LOWER(u.city) = LOWER(ci.name)
     WHERE u.id = $1`,
    [userId]
  );
  
  const user = userResult.rows[0] || { city_id: null, preferences: {} };
  
  // Get user's activity (viewed categories, booked events)
  const activityResult = await pool.query(
    `SELECT e.category_id, c.name as category_name
     FROM user_activities ua
     JOIN events e ON ua.event_id = e.id
     JOIN categories c ON e.category_id = c.id
     WHERE ua.user_id = $1
     GROUP BY e.category_id, c.name
     ORDER BY MAX(ua.created_at) DESC
     LIMIT 5`,
    [userId]
  );
  
  const preferredCategories = activityResult.rows.map(row => row.category_id);
  
  // Build recommendation query with scoring
  let query = `
    SELECT e.*, c.name as category_name, ci.name as city_name,
           (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories,
           (
             CASE 
               WHEN e.city_id = $1 THEN 10
               ELSE 0
             END +
             CASE 
               WHEN e.category_id = ANY($2) THEN 15
               ELSE 0
             END +
             (e.popularity / 10)
           ) as score
    FROM events e
    LEFT JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    WHERE e.status = 'PUBLISHED'
      AND e.start_date > NOW()
    ORDER BY score DESC, e.start_date ASC
    LIMIT 20
  `;
  
  const result = await pool.query(query, [user.city_id, preferredCategories]);
  
  // Cache for 1 hour
  await setCache(cacheKey, result.rows, 3600);
  
  return result.rows;
};

export const getTrendingEvents = async (limit, cityParam) => {
  // If cityParam is a string (name), lookup the ID
  let cityId = cityParam;
  if (cityParam && typeof cityParam === 'string' && cityParam.length > 0 && !cityParam.includes('-')) {
    const cityLookup = await pool.query('SELECT id FROM cities WHERE LOWER(name) = LOWER($1)', [cityParam]);
    cityId = cityLookup.rows[0]?.id;
  }

  const cacheKey = `trending:${cityId || 'all'}`;
  const cached = await getCache(cacheKey);
  if (cached) return cached;
  
  let query = `
    SELECT e.*, c.name as category_name, ci.name as city_name,
           (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories,
           (SELECT COUNT(*) FROM bookings b WHERE b.event_id = e.id AND b.status = 'CONFIRMED') as booking_count
    FROM events e
    LEFT JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    WHERE e.status = 'PUBLISHED'
      AND e.start_date > NOW()
  `;
  
  const values = [];
  let paramCount = 1;
  
  if (cityId) {
    query += ` AND e.city_id = $${paramCount++}`;
    values.push(cityId);
  }
  
  query += ` ORDER BY e.popularity DESC, booking_count DESC, e.start_date ASC`;
  query += ` LIMIT $${paramCount}`;
  values.push(limit);
  
  const result = await pool.query(query, values);
  
  // Cache for 30 minutes
  await setCache(cacheKey, result.rows, 1800);
  
  return result.rows;
};

export const getNearbyEvents = async (cityName, limit) => {
  // Lookup city ID by name
  const cityResult = await pool.query(
    'SELECT id FROM cities WHERE LOWER(name) = LOWER($1) AND is_active = true',
    [cityName]
  );
  
  if (cityResult.rows.length === 0) {
    return [];
  }
  
  const cityId = cityResult.rows[0].id;
  
  const result = await pool.query(
    `SELECT e.*, c.name as category_name, ci.name as city_name,
            (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories
     FROM events e
     LEFT JOIN categories c ON e.category_id = c.id
     LEFT JOIN cities ci ON e.city_id = ci.id
     WHERE e.status = 'PUBLISHED'
       AND e.start_date > NOW()
       AND e.city_id = $1
     ORDER BY e.start_date ASC
     LIMIT $2`,
    [cityId, limit]
  );
  
  return result.rows;
};

export const getEventsByCategory = async (categorySlug, limit, cityName) => {
  let query = `
    SELECT e.*, c.name as category_name, ci.name as city_name,
           (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories
    FROM events e
    JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    WHERE e.status = 'PUBLISHED'
      AND e.start_date > NOW()
      AND c.slug = $1
  `;
  
  const values = [categorySlug];
  let paramCount = 2;
  
  if (cityName) {
    // Lookup city ID by name
    const cityResult = await pool.query(
      'SELECT id FROM cities WHERE LOWER(name) = LOWER($1) AND is_active = true',
      [cityName]
    );
    
    if (cityResult.rows.length > 0) {
      query += ` AND e.city_id = $${paramCount++}`;
      values.push(cityResult.rows[0].id);
    }
  }
  
  query += ` ORDER BY e.start_date ASC LIMIT $${paramCount}`;
  values.push(limit);
  
  const result = await pool.query(query, values);
  
  return result.rows;
};

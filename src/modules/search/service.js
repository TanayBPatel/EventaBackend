import { pool } from '../../config/database.js';
import { searchEvents as meiliSearchEvents } from '../../utils/searchService.js';
import { buildSessionBoostMap, rerankEvents } from '../../utils/rankingEngine.js';

const fetchRecentTelemetry = async (userId, sessionId, minutesBack = 30) => {
  const conditions = [];
  const values = [Date.now() - minutesBack * 60 * 1000];

  if (userId) {
    values.push(userId);
    conditions.push(`user_id::text = $${values.length}`);
  }

  if (sessionId) {
    values.push(sessionId);
    conditions.push(`session_id::text = $${values.length}`);
  }

  if (conditions.length === 0) return [];

  const result = await pool.query(
    `SELECT event_id, action_type, click_timestamp
     FROM user_activity_telemetry
     WHERE click_timestamp >= $1
       AND (${conditions.join(' OR ')})
     ORDER BY click_timestamp DESC
     LIMIT 1000`,
    values
  );

  return result.rows;
};

const applySessionRanking = async (events, context) => {
  const telemetryRows = await fetchRecentTelemetry(context.userId, context.sessionId);
  const boostMap = buildSessionBoostMap(telemetryRows);
  return rerankEvents(events, boostMap, 50);
};

export const searchEvents = async (filters, context = {}) => {
  const { query, city, category, limit, offset } = filters;
  
  try {
    const searchFilters = {
      limit,
      offset,
      status: 'PUBLISHED',
    };
    
    if (city) searchFilters.city = city;
    if (category) searchFilters.category = category;
    
    const results = await meiliSearchEvents(query || '', searchFilters);
    const rankedEvents = await applySessionRanking(results.hits || [], context);
    
    return {
      events: rankedEvents,
      total: results.estimatedTotalHits,
      limit,
      offset,
    };
  } catch (error) {
    console.error('MeiliSearch error, falling back to PostgreSQL:', error);
    
    return await postgresSearch(filters, context);
  }
};

// Fallback PostgreSQL search
const postgresSearch = async (filters, context = {}) => {
  const { query, city, category, limit, offset } = filters;
  
  let sql = `
    SELECT e.*, c.name as category_name, ci.name as city_name
    FROM events e
    LEFT JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    WHERE 1=1
  `;
  
  const values = [];
  let paramCount = 1;
  
  if (query) {
    sql += ` AND (
      e.title ILIKE $${paramCount} OR 
      e.description ILIKE $${paramCount} OR
      e.venue ILIKE $${paramCount}
    )`;
    values.push(`%${query}%`);
    paramCount++;
  }
  
  if (city) {
    sql += ` AND ci.name ILIKE $${paramCount}`;
    values.push(`%${city}%`);
    paramCount++;
  }
  
  if (category) {
    sql += ` AND c.name ILIKE $${paramCount}`;
    values.push(`%${category}%`);
    paramCount++;
  }
  
  sql += ` ORDER BY e.popularity DESC, e.start_date ASC`;
  sql += ` LIMIT $${paramCount} OFFSET $${paramCount + 1}`;
  values.push(limit, offset);
  
  const result = await pool.query(sql, values);
  const rankedEvents = await applySessionRanking(result.rows, context);
  
  return {
    events: rankedEvents,
    total: result.rows.length,
    limit,
    offset,
  };
};

export const getAutocompleteSuggestions = async (query) => {
  const result = await pool.query(
    `SELECT DISTINCT title 
     FROM events 
     WHERE title ILIKE $1
     LIMIT 10`,
    [`%${query}%`]
  );
  
  return result.rows.map(row => row.title);
};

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
  return rerankEvents(events, boostMap, 0.25);
};

const resolveFilterNames = async (city, category) => {
  let resolvedCity = city || null;
  let resolvedCategory = category || null;

  try {
    if (city) {
      const cityRes = await pool.query(
        'SELECT name FROM cities WHERE LOWER(name) = LOWER($1) LIMIT 1',
        [city]
      );
      if (cityRes.rows.length > 0) resolvedCity = cityRes.rows[0].name;
    }

    if (category) {
      const catRes = await pool.query(
        'SELECT name FROM categories WHERE LOWER(name) = LOWER($1) OR LOWER(slug) = LOWER($1) LIMIT 1',
        [category]
      );
      if (catRes.rows.length > 0) resolvedCategory = catRes.rows[0].name;
    }
  } catch (err) {
    console.warn('Filter resolution non-fatal error:', err.message);
  }

  return { resolvedCity, resolvedCategory };
};

export const searchEvents = async (filters, context = {}) => {
  const rawQuery = filters.query || filters.q || '';
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const { city, category, limit = 20, offset = 0 } = filters;
  
  const { resolvedCity, resolvedCategory } = await resolveFilterNames(city, category);

  try {
    const searchFilters = {
      limit,
      offset,
      status: 'PUBLISHED',
    };
    
    if (resolvedCity) searchFilters.city = resolvedCity;
    if (resolvedCategory) searchFilters.category = resolvedCategory;
    
    const results = await meiliSearchEvents(query, searchFilters);

    // Use MeiliSearch only when it produced hits. src/config/meilisearch.js
    // swallows connection errors and returns `{ hits: [] }`, so an empty
    // result is indistinguishable from "MeiliSearch is down" and must fall
    // through to PostgreSQL (otherwise the fallback never runs).
    if (results && Array.isArray(results.hits) && results.hits.length > 0) {
      const normalizedHits = results.hits.map(hit => ({
        ...hit,
        start_date: hit.start_date || hit.startDate,
        end_date: hit.end_date || hit.endDate,
        city_name: hit.city_name || hit.city,
        category_name: hit.category_name || hit.category,
        banner_image: hit.banner_image || hit.bannerImage || null,
        available_seats: hit.available_seats !== undefined ? hit.available_seats : (hit.total_seats || 0),
        total_seats: hit.total_seats || 0,
        seat_categories: hit.seat_categories || [],
      }));

      const rankedEvents = await applySessionRanking(normalizedHits, context);
      
      return {
        events: rankedEvents,
        total: results.estimatedTotalHits || results.hits.length,
        limit,
        offset,
        engine: 'MEILISEARCH',
        intentReranked: true,
      };
    }

    throw new Error('MeiliSearch returned no hits');
  } catch (error) {
    console.warn('MeiliSearch Cloud unavailable or empty, falling back to PostgreSQL:', error.message);
    
    const fallbackResults = await postgresSearch({
      ...filters,
      query,
      city: resolvedCity || city,
      category: resolvedCategory || category,
    }, context);

    return {
      ...fallbackResults,
      engine: 'POSTGRES_FALLBACK',
      intentReranked: true,
    };
  }
};

// Fallback PostgreSQL search
const postgresSearch = async (filters, context = {}) => {
  const { query, city, category, limit = 20, offset = 0 } = filters;
  
  let sql = `
    SELECT e.*, c.name as category_name, ci.name as city_name,
           (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) 
            FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories
    FROM events e
    LEFT JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    WHERE e.status = 'PUBLISHED'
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
    sql += ` AND (c.name ILIKE $${paramCount} OR c.slug ILIKE $${paramCount})`;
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

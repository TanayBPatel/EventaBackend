import { searchEvents as meiliSearchEvents } from '../../config/meilisearch.js';
import { pool } from '../../config/database.js';

export const searchEvents = async (filters) => {
  const { query, city, category, limit, offset } = filters;
  
  // Use PostgreSQL directly (skip MeiliSearch for now)
  return await postgresSearch(filters);
  
  /* MeiliSearch disabled - uncomment to re-enable
  try {
    // Use MeiliSearch for text search
    const searchFilters = {
      limit,
      offset,
      status: 'PUBLISHED',
    };
    
    if (city) searchFilters.city = city;
    if (category) searchFilters.category = category;
    
    const results = await meiliSearchEvents(query || '', searchFilters);
    
    return {
      events: results.hits,
      total: results.estimatedTotalHits,
      limit,
      offset,
    };
  } catch (error) {
    console.error('MeiliSearch error, falling back to PostgreSQL:', error);
    
    // Fallback to PostgreSQL full-text search
    return await postgresSearch(filters);
  }
  */
};

// Fallback PostgreSQL search
const postgresSearch = async (filters) => {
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
  
  return {
    events: result.rows,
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

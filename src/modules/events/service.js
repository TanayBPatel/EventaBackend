import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { deleteEventFromIndex } from '../../config/meilisearch.js';
import { addEventToIndex } from '../../utils/searchService.js';

export const createEvent = async (eventData) => {
  const {
    organizerId,
    title,
    description,
    category,
    venue,
    city,
    startDate,
    endDate,
    bannerImage,
    totalSeats,
    tags,
    seatCategories,
    status,
  } = eventData;
  
  // Lookup city by name
  const cityResult = await pool.query(
    'SELECT id FROM cities WHERE LOWER(name) = LOWER($1) AND is_active = true',
    [city]
  );
  
  // Lookup category by name or slug
  const categoryResult = await pool.query(
    'SELECT id FROM categories WHERE LOWER(name) = LOWER($1) OR LOWER(slug) = LOWER($1)',
    [category]
  );
  
  // If city or category not found, return available options
  if (cityResult.rows.length === 0 || categoryResult.rows.length === 0) {
    const [availableCities, availableCategories] = await Promise.all([
      pool.query('SELECT id, name, state, country FROM cities WHERE is_active = true ORDER BY name'),
      pool.query('SELECT id, name, slug, description FROM categories ORDER BY name')
    ]);
    
    const errors = [];
    if (cityResult.rows.length === 0) {
      errors.push(`City "${city}" not found.`);
    }
    if (categoryResult.rows.length === 0) {
      errors.push(`Category "${category}" not found.`);
    }
    
    throw new AppError(
      `${errors.join(' ')} Please select from the available options.`,
      400,
      {
        availableCities: availableCities.rows,
        availableCategories: availableCategories.rows
      }
    );
  }
  
  const cityId = cityResult.rows[0].id;
  const categoryId = categoryResult.rows[0].id;
  
  return await transaction(async (client) => {
    
    // Create event
    const eventResult = await client.query(
      `INSERT INTO events (
        organizer_id, title, description, category_id, venue, city_id,
        start_date, end_date, banner_image, total_seats, available_seats, tags, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *`,
      [
        organizerId,
        title,
        description,
        categoryId,
        venue,
        cityId,
        startDate,
        endDate,
        bannerImage,
        totalSeats,
        totalSeats,
        tags || [],
        status || 'PUBLISHED',
      ]
    );
    
    const event = eventResult.rows[0];
    
    try {
      await addEventToIndex(event);
    } catch (error) {
      console.warn('MeiliSearch index error for event creation', error);
    }
    
    const createdEvent = event;
    
    for (const category of seatCategories) {
      const categoryResult = await client.query(
        `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [createdEvent.id, category.name, category.price, category.quantity || category.totalSeats, category.quantity || category.totalSeats]
      );
      
      const categoryId = categoryResult.rows[0].id;
      
      // Create seats
      for (let i = 1; i <= (category.quantity || category.totalSeats); i++) {
        const seatNumber = `${category.name.substring(0, 1).toUpperCase()}${i}`;
        const row = Math.ceil(i / 10);
        
        await client.query(
          `INSERT INTO seats (event_id, seat_category_id, seat_number, row, section, status)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [createdEvent.id, categoryId, seatNumber, row.toString(), category.name, 'AVAILABLE']
        );
      }
    }
    
    return createdEvent;
  });
};

export const getAllEvents = async (filters) => {
  const { city, category, status, startDate, endDate, q, page, limit } = filters;
  
  // Lookup city ID if city name provided
  let cityId = null;
  if (city) {
    const cityResult = await pool.query(
      'SELECT id FROM cities WHERE LOWER(name) = LOWER($1) AND is_active = true',
      [city]
    );
    if (cityResult.rows.length > 0) {
      cityId = cityResult.rows[0].id;
    }
  }
  
  // Lookup category ID if category name/slug provided
  let categoryId = null;
  if (category) {
    const categoryResult = await pool.query(
      'SELECT id FROM categories WHERE LOWER(name) = LOWER($1) OR LOWER(slug) = LOWER($1)',
      [category]
    );
    if (categoryResult.rows.length > 0) {
      categoryId = categoryResult.rows[0].id;
    }
  }
  
  let query = `
    SELECT e.*, c.name as category_name, ci.name as city_name,
           u.name as organizer_name,
           (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories,
           (SELECT COUNT(*) FROM bookings b WHERE b.event_id = e.id AND b.status = 'CONFIRMED') as bookings_count
    FROM events e
    LEFT JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    LEFT JOIN users u ON e.organizer_id = u.id
    WHERE 1=1
  `;
  
  const values = [];
  let paramCount = 1;

  if (q) {
    query += ` AND (e.title ILIKE $${paramCount} OR e.description ILIKE $${paramCount} OR e.venue ILIKE $${paramCount})`;
    values.push(`%${q}%`);
    paramCount++;
  }
  
  if (cityId) {
    query += ` AND ci.id = $${paramCount++}`;
    values.push(cityId);
  }
  
  if (categoryId) {
    query += ` AND c.id = $${paramCount++}`;
    values.push(categoryId);
  }
  
  if (status) {
    query += ` AND e.status = $${paramCount++}`;
    values.push(status);
  }
  
  if (startDate) {
    query += ` AND e.start_date >= $${paramCount++}`;
    values.push(startDate);
  }
  
  if (endDate) {
    query += ` AND e.end_date <= $${paramCount++}`;
    values.push(endDate);
  }
  
  query += ` ORDER BY e.start_date ASC`;
  
  const offset = (page - 1) * limit;
  query += ` LIMIT $${paramCount++} OFFSET $${paramCount++}`;
  values.push(limit, offset);
  
  const result = await pool.query(query, values);
  
  // Get total count - build a simpler count query
  let countQuery = `
    SELECT COUNT(*) 
    FROM events e
    LEFT JOIN categories c ON e.category_id = c.id
    LEFT JOIN cities ci ON e.city_id = ci.id
    LEFT JOIN users u ON e.organizer_id = u.id
    WHERE 1=1
  `;
  
  let countParamCount = 1;
  const countValues = [];
  
  if (cityId) {
    countQuery += ` AND ci.id = $${countParamCount++}`;
    countValues.push(cityId);
  }
  
  if (categoryId) {
    countQuery += ` AND c.id = $${countParamCount++}`;
    countValues.push(categoryId);
  }
  
  if (status) {
    countQuery += ` AND e.status = $${countParamCount++}`;
    countValues.push(status);
  }
  
  if (startDate) {
    countQuery += ` AND e.start_date >= $${countParamCount++}`;
    countValues.push(startDate);
  }
  
  if (endDate) {
    countQuery += ` AND e.end_date <= $${countParamCount++}`;
    countValues.push(endDate);
  }
  
  const countResult = await pool.query(countQuery, countValues);
  const totalCount = parseInt(countResult.rows[0].count);
  
  return {
    events: result.rows,
    pagination: {
      page,
      limit,
      total: totalCount,
      pages: Math.ceil(totalCount / limit),
    },
  };
};

export const getEventById = async (eventId) => {
  const result = await pool.query(
    `SELECT e.*, 
            c.name as category_name, c.slug as category_slug,
            ci.name as city_name, ci.state as city_state,
            u.name as organizer_name, u.email as organizer_email,
            (SELECT json_agg(json_build_object(
              'id', sc.id,
              'name', sc.name,
              'price', sc.price,
              'totalSeats', sc.total_seats,
              'availableSeats', sc.available_seats
            )) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories
     FROM events e
     LEFT JOIN categories c ON e.category_id = c.id
     LEFT JOIN cities ci ON e.city_id = ci.id
     LEFT JOIN users u ON e.organizer_id = u.id
     WHERE e.id = $1`,
    [eventId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Event not found', 404);
  }
  
  return result.rows[0];
};

export const updateEvent = async (eventId, userId, userRole, updates) => {
  // Check ownership
  const eventCheck = await pool.query(
    'SELECT organizer_id FROM events WHERE id = $1',
    [eventId]
  );
  
  if (eventCheck.rows.length === 0) {
    throw new AppError('Event not found', 404);
  }
  
  if (userRole !== 'ADMIN' && eventCheck.rows[0].organizer_id !== userId) {
    throw new AppError('Not authorized to update this event', 403);
  }
  
  // Handle city lookup if provided
  if (updates.city) {
    const cityResult = await pool.query(
      'SELECT id FROM cities WHERE LOWER(name) = LOWER($1) AND is_active = true',
      [updates.city]
    );
    if (cityResult.rows.length === 0) {
      const availableCities = await pool.query(
        'SELECT id, name, state, country FROM cities WHERE is_active = true ORDER BY name'
      );
      throw new AppError(
        `City "${updates.city}" not found. Please select from the available options.`,
        400,
        { availableCities: availableCities.rows }
      );
    }
    updates.cityId = cityResult.rows[0].id;
    delete updates.city;
  }
  
  // Handle category lookup if provided
  if (updates.category) {
    const categoryResult = await pool.query(
      'SELECT id FROM categories WHERE LOWER(name) = LOWER($1) OR LOWER(slug) = LOWER($1)',
      [updates.category]
    );
    if (categoryResult.rows.length === 0) {
      const availableCategories = await pool.query(
        'SELECT id, name, slug, description FROM categories ORDER BY name'
      );
      throw new AppError(
        `Category "${updates.category}" not found. Please select from the available options.`,
        400,
        { availableCategories: availableCategories.rows }
      );
    }
    updates.categoryId = categoryResult.rows[0].id;
    delete updates.category;
  }
  
  const fields = [];
  const values = [];
  let paramCount = 1;
  
  const allowedFields = ['title', 'description', 'venue', 'startDate', 'endDate', 'bannerImage', 'status', 'tags', 'cityId', 'categoryId'];
  
  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      const dbField = field.replace(/([A-Z])/g, '_$1').toLowerCase();
      fields.push(`${dbField} = $${paramCount++}`);
      values.push(updates[field]);
    }
  }
  
  if (fields.length === 0) {
    throw new AppError('No fields to update', 400);
  }
  
  values.push(eventId);
  
  const result = await pool.query(
    `UPDATE events SET ${fields.join(', ')}
     WHERE id = $${paramCount}
     RETURNING *`,
    values
  );
  
  // Update search index
  if (result.rows[0].status === 'PUBLISHED') {
    try {
      await addEventToIndex(result.rows[0]);
    } catch (e) {
      console.warn('Index update failed', e);
    }
  }
  
  return result.rows[0];
};

export const deleteEvent = async (eventId) => {
  const result = await pool.query('DELETE FROM events WHERE id = $1 RETURNING id', [eventId]);
  
  if (result.rows.length === 0) {
    throw new AppError('Event not found', 404);
  }
  
  await deleteEventFromIndex(eventId);
};

export const getEventSeats = async (eventId) => {
  const result = await pool.query(
    `SELECT s.id, s.seat_number, s.row, s.section, s.status,
            sc.name as category_name, sc.price
     FROM seats s
     JOIN seat_categories sc ON s.seat_category_id = sc.id
     WHERE s.event_id = $1
     ORDER BY sc.price DESC, s.seat_number`,
    [eventId]
  );
  
  return result.rows;
};

export const getEventsByOrganizer = async (organizerId) => {
  const result = await pool.query(
    `SELECT e.*, c.name as category_name, ci.name as city_name,
            (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories,
            (SELECT COUNT(*) FROM bookings b WHERE b.event_id = e.id AND b.status = 'CONFIRMED') as bookings_count
     FROM events e
     LEFT JOIN categories c ON e.category_id = c.id
     LEFT JOIN cities ci ON e.city_id = ci.id
     WHERE e.organizer_id = $1
     ORDER BY e.created_at DESC`,
    [organizerId]
  );
  
  return result.rows;
};

export const getOrganizerStats = async (organizerId) => {
  const statsResult = await pool.query(
    `SELECT 
      COALESCE(SUM(b.total_amount), 0) as total_revenue,
      COUNT(b.id) as tickets_sold,
      (SELECT COUNT(*) FROM tickets t 
       JOIN events e2 ON t.event_id = e2.id 
       WHERE e2.organizer_id = $1 AND t.status = 'USED') as attendees_count
     FROM bookings b
     JOIN events e ON b.event_id = e.id
     WHERE e.organizer_id = $1 AND b.status = 'CONFIRMED'`,
    [organizerId]
  );

  return statsResult.rows[0];
};

export const trackActivity = async (userId, eventId, activityType) => {
  await pool.query(
    'INSERT INTO user_activities (user_id, event_id, activity_type) VALUES ($1, $2, $3)',
    [userId, eventId, activityType]
  );
  
  // Update event popularity
  await pool.query(
    'UPDATE events SET popularity = popularity + 1 WHERE id = $1',
    [eventId]
  );
};

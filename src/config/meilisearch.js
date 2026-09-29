import { MeiliSearch } from 'meilisearch';
import { config } from './env.js';
import { pool } from './database.js';

export const meiliClient = new MeiliSearch({
  host: config.meilisearch.host,
  apiKey: config.meilisearch.apiKey,
});

export const EVENTS_INDEX = 'events';

// Initialize search index
export const initializeSearchIndex = async () => {
  try {
    const index = meiliClient.index(EVENTS_INDEX);
    
    // Configure searchable attributes
    await index.updateSearchableAttributes([
      'title',
      'description',
      'venue',
      'city',
      'city_name',
      'category',
      'category_name',
      'tags',
    ]);
    
    // Configure filterable attributes
    await index.updateFilterableAttributes([
      'category',
      'category_name',
      'city',
      'city_name',
      'startDate',
      'start_date',
      'status',
      'organizerId',
    ]);
    
    // Configure sortable attributes
    await index.updateSortableAttributes([
      'startDate',
      'start_date',
      'createdAt',
      'popularity',
    ]);
    
    console.log('✅ MeiliSearch index configured');
  } catch (error) {
    console.error('❌ MeiliSearch initialization error:', error.message);
  }
};

// Index event with enriched names and full card attributes
export const indexEvent = async (event) => {
  try {
    const index = meiliClient.index(EVENTS_INDEX);
    
    let cityName = event.city || event.city_name;
    let categoryName = event.category || event.category_name;
    let seatCategories = event.seat_categories;

    // If city or category names are missing, resolve them from PostgreSQL
    if ((!cityName && event.city_id) || (!categoryName && event.category_id) || !seatCategories) {
      try {
        const details = await pool.query(
          `SELECT c.name as category_name, ci.name as city_name,
                  (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) 
                   FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories
           FROM events e 
           LEFT JOIN categories c ON e.category_id = c.id 
           LEFT JOIN cities ci ON e.city_id = ci.id 
           WHERE e.id = $1`,
          [event.id]
        );
        if (details.rows.length > 0) {
          cityName = cityName || details.rows[0].city_name;
          categoryName = categoryName || details.rows[0].category_name;
          seatCategories = seatCategories || details.rows[0].seat_categories || [];
        }
      } catch (dbErr) {
        console.warn('Could not enrich event metadata for MeiliSearch:', dbErr.message);
      }
    }

    const startDate = event.start_date || event.startDate;
    const endDate = event.end_date || event.endDate;

    await index.addDocuments([
      {
        id: event.id,
        title: event.title,
        description: event.description,
        venue: event.venue,
        city: cityName || null,
        city_name: cityName || null,
        category: categoryName || null,
        category_name: categoryName || null,
        banner_image: event.banner_image || event.bannerImage || null,
        tags: event.tags || [],
        startDate,
        start_date: startDate,
        endDate,
        end_date: endDate,
        status: event.status,
        organizerId: event.organizer_id || event.organizerId,
        popularity: event.popularity || 0,
        available_seats: event.available_seats !== undefined ? event.available_seats : (event.total_seats || 0),
        total_seats: event.total_seats || 0,
        seat_categories: seatCategories || [],
        createdAt: event.created_at || event.createdAt,
      },
    ]);
  } catch (error) {
    console.error('Error indexing event:', error);
  }
};

// Delete event from index
export const deleteEventFromIndex = async (eventId) => {
  try {
    const index = meiliClient.index(EVENTS_INDEX);
    await index.deleteDocument(eventId);
  } catch (error) {
    console.error('Error deleting event from index:', error);
  }
};

// Search events
export const searchEvents = async (query, filters = {}) => {
  try {
    const index = meiliClient.index(EVENTS_INDEX);
    
    const filterArray = [];
    if (filters.city) {
      filterArray.push(`(city = "${filters.city}" OR city_name = "${filters.city}")`);
    }
    if (filters.category) {
      filterArray.push(`(category = "${filters.category}" OR category_name = "${filters.category}")`);
    }
    if (filters.status) {
      filterArray.push(`status = "${filters.status}"`);
    }
    
    const searchParams = {
      limit: filters.limit || 20,
      offset: filters.offset || 0,
      showRankingScore: true,
    };
    
    if (filterArray.length > 0) {
      searchParams.filter = filterArray;
    }
    
    if (filters.sort) {
      searchParams.sort = [filters.sort];
    }
    
    const results = await index.search(query || '', searchParams);
    return results;
  } catch (error) {
    console.error('Search error:', error);
    return { hits: [], estimatedTotalHits: 0 };
  }
};

export default meiliClient;


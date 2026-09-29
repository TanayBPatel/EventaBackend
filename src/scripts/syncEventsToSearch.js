import { pool } from '../config/database.js';
import { addEventToIndex } from '../utils/searchService.js';
import { initializeSearchIndex } from '../config/meilisearch.js';

const syncEventsToSearch = async () => {
  try {
    console.log('🔄 Initializing MeiliSearch index schema...');
    await initializeSearchIndex();

    console.log('🔄 Fetching all events with categories and cities...');
    const result = await pool.query(`
      SELECT e.*, c.name as category, c.name as category_name,
             ci.name as city, ci.name as city_name,
             (SELECT json_agg(json_build_object('name', sc.name, 'price', sc.price, 'total_seats', sc.total_seats, 'available_seats', sc.available_seats)) 
              FROM seat_categories sc WHERE sc.event_id = e.id) as seat_categories
      FROM events e
      LEFT JOIN categories c ON e.category_id = c.id
      LEFT JOIN cities ci ON e.city_id = ci.id
      ORDER BY e.created_at ASC
    `);

    console.log(`📡 Syncing ${result.rows.length} events to Cloud MeiliSearch...`);
    let indexedCount = 0;
    for (const event of result.rows) {
      try {
        await addEventToIndex(event);
        indexedCount++;
      } catch (error) {
        console.error('Error indexing event', event.id, error.message);
      }
    }
    console.log(`✅ Successfully synced ${indexedCount}/${result.rows.length} events to Cloud MeiliSearch`);
  } catch (error) {
    console.error('Sync events to MeiliSearch failed', error);
  } finally {
    process.exit(0);
  }
};

syncEventsToSearch();


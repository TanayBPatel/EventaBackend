import { pool } from '../config/database.js';
import { addEventToIndex } from '../utils/searchService.js';

const syncEventsToSearch = async () => {
  try {
    const result = await pool.query('SELECT * FROM events');
    for (const event of result.rows) {
      try {
        await addEventToIndex(event);
      } catch (error) {
        console.error('Error indexing event', event.id, error);
      }
    }
    console.log('Event sync to MeiliSearch completed');
  } catch (error) {
    console.error('Sync events to MeiliSearch failed', error);
  } finally {
    process.exit(0);
  }
};

syncEventsToSearch();


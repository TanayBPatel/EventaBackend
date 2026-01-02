import { MeiliSearch } from 'meilisearch';
import { config } from './env.js';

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
      'category',
      'tags',
    ]);
    
    // Configure filterable attributes
    await index.updateFilterableAttributes([
      'category',
      'city',
      'startDate',
      'status',
      'organizerId',
    ]);
    
    // Configure sortable attributes
    await index.updateSortableAttributes([
      'startDate',
      'createdAt',
      'popularity',
    ]);
    
    console.log('✅ MeiliSearch index configured');
  } catch (error) {
    console.error('❌ MeiliSearch initialization error:', error.message);
  }
};

// Index event
export const indexEvent = async (event) => {
  try {
    const index = meiliClient.index(EVENTS_INDEX);
    await index.addDocuments([
      {
        id: event.id,
        title: event.title,
        description: event.description,
        venue: event.venue,
        city: event.city,
        category: event.category,
        tags: event.tags || [],
        startDate: event.start_date,
        status: event.status,
        organizerId: event.organizer_id,
        popularity: event.popularity || 0,
        createdAt: event.created_at,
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
    if (filters.city) filterArray.push(`city = "${filters.city}"`);
    if (filters.category) filterArray.push(`category = "${filters.category}"`);
    if (filters.status) filterArray.push(`status = "${filters.status}"`);
    
    const searchParams = {
      limit: filters.limit || 20,
      offset: filters.offset || 0,
    };
    
    if (filterArray.length > 0) {
      searchParams.filter = filterArray;
    }
    
    if (filters.sort) {
      searchParams.sort = [filters.sort];
    }
    
    const results = await index.search(query, searchParams);
    return results;
  } catch (error) {
    console.error('Search error:', error);
    return { hits: [], estimatedTotalHits: 0 };
  }
};

export default meiliClient;

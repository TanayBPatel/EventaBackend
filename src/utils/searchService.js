import { indexEvent, searchEvents as meiliSearchEvents } from '../config/meilisearch.js';

export const addEventToIndex = async (event) => {
  await indexEvent(event);
};

export const searchEvents = async (query, filters) => {
  return await meiliSearchEvents(query, filters);
};


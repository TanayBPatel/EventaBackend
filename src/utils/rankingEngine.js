const INTERACTION_STRENGTH = {
  VIEW: 0.2,
  CLICK: 0.5,
  PAN: 0.3,
  HOVER: 0.15,
  CART: 0.8,
  BOOK: 1.0,
};

const RECENCY_DECAY_SECONDS = 300;

export const getInteractionStrength = (actionType) => {
  return INTERACTION_STRENGTH[String(actionType || '').toUpperCase()] || 0.1;
};

export const calculateRecencyWeight = (ageSeconds) => {
  if (ageSeconds < 0) return 1;
  return Math.exp(-ageSeconds / RECENCY_DECAY_SECONDS);
};

export const calculateSessionBoost = (interactions, nowMs = Date.now()) => {
  return interactions.reduce((total, row) => {
    const timestamp = Number(row.click_timestamp || row.timestamp || 0);
    if (!timestamp) return total;

    const ageSeconds = Math.max(0, (nowMs - timestamp) / 1000);
    const strength = getInteractionStrength(row.action_type || row.actionType);
    const recency = calculateRecencyWeight(ageSeconds);

    return total + strength * recency;
  }, 0);
};

export const buildSessionBoostMap = (telemetryRows, nowMs = Date.now()) => {
  const grouped = new Map();

  for (const row of telemetryRows) {
    const eventId = String(row.event_id || row.eventId || row.id || '');
    if (!eventId) continue;

    if (!grouped.has(eventId)) {
      grouped.set(eventId, []);
    }
    grouped.get(eventId).push(row);
  }

  const boosts = new Map();
  for (const [eventId, interactions] of grouped.entries()) {
    boosts.set(eventId, calculateSessionBoost(interactions, nowMs));
  }

  return boosts;
};

export const getEventIdentifier = (event) => {
  if (!event) return null;
  return String(event.id || event.event_id || event.eventId || '');
};

export const rerankEvents = (events, sessionBoostMap, alpha = 50) => {
  if (!Array.isArray(events) || events.length === 0) return [];

  return events
    .map((event, index) => {
      const eventId = getEventIdentifier(event);
      const sessionBoost = eventId ? Number(sessionBoostMap.get(eventId) || 0) : 0;
      const baseScore = Number(event._rankingScore || event.popularity || (events.length - index));
      const finalScore = baseScore + alpha * sessionBoost;

      return {
        ...event,
        session_boost: Number(sessionBoost.toFixed(6)),
        base_score: Number(baseScore.toFixed(6)),
        final_score: Number(finalScore.toFixed(6)),
      };
    })
    .sort((a, b) => b.final_score - a.final_score);
};

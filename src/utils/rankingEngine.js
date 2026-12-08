/**
 * Backwards-compatible facade for the extracted intent-ranking module.
 *
 * The canonical implementation lives in `lib/intent-ranking`
 * (@tanaybpatel/intent-ranking) so it can be versioned and published independently.
 * Existing imports inside the application keep working through this re-export.
 */
export {
  INTERACTION_STRENGTH,
  RECENCY_DECAY_SECONDS,
  getInteractionStrength,
  calculateRecencyWeight,
  calculateSessionBoost,
  buildSessionBoostMap,
  getEventIdentifier,
  rerankEvents,
} from '../../lib/intent-ranking/index.js';

export { default } from '../../lib/intent-ranking/index.js';

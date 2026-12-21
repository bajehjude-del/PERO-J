/**
 * router/registry.js
 *
 * Central event-handler registry for the indexer.
 *
 * Usage
 * ─────
 * Import `dispatch` and call it with a decoded contract event. The registry
 * looks up the event's `function` field and delegates to the matching handler.
 * Unknown event types are silently ignored so the indexer loop is never
 * interrupted by unregistered events.
 *
 * Adding a new handler
 * ────────────────────
 *   1. Create indexer/src/handlers/<event-name>.js and export a default
 *      `handle<EventName>(event)` function.
 *   2. Import it here and add an entry to HANDLERS.
 */

import { handleBetPlaced } from "../handlers/bet-placed.js";

/**
 * Map of contract event function names to their handler functions.
 *
 * Keys must match the `function` field on decoded contract events exactly.
 *
 * @type {Map<string, (event: object) => Promise<unknown>>}
 */
export const HANDLERS = new Map([
  ["BetPlaced", handleBetPlaced],
]);

/**
 * Dispatch a decoded contract event to its registered handler.
 *
 * Returns the handler's return value when a handler is found, or `null` when
 * the event type is not registered (not an error — the indexer receives many
 * event types it does not need to process).
 *
 * @param {object} event - Decoded contract event. Must have a `function` string field.
 * @returns {Promise<unknown>} The handler result, or null if no handler is registered.
 */
export async function dispatch(event) {
  const handler = HANDLERS.get(event?.function);
  if (!handler) {
    return null;
  }
  return handler(event);
}

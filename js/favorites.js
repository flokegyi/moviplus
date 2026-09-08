/**
 * favorites.js
 * ------------
 * ALL localStorage access for favorites lives in this file — no other
 * file touches localStorage directly. Mirrors how api.js is the only
 * file that knows about TMDB: ui.js and app.js only ever see the
 * small set of functions exported below.
 *
 * What's actually stored: just an array of movie ID strings, under
 * one key. Not full movie objects — those can always be re-fetched
 * via api.js's getMovieDetails(), so storing them here would just be
 * duplicated data that could go stale. See the data-flow notes at
 * the bottom of this file.
 */

const STORAGE_KEY = 'moviehub:favorites';

/**
 * @returns {string[]} favorited movie IDs, always as strings
 */
function readFavoriteIds() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (error) {
    // Corrupted JSON, localStorage disabled (e.g. some private-browsing
    // modes), or a quota/security error — fail safe with an empty list
    // rather than breaking the app.
    console.error('[favorites.js] Failed to read favorites from localStorage:', error.message);
    return [];
  }
}

function writeFavoriteIds(ids) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch (error) {
    console.error('[favorites.js] Failed to save favorites to localStorage:', error.message);
  }
}

/**
 * @returns {string[]} every favorited movie ID
 */
export function getFavoriteIds() {
  return readFavoriteIds();
}

/**
 * @param {number|string} movieId
 * @returns {boolean}
 */
export function isFavorite(movieId) {
  return readFavoriteIds().includes(String(movieId));
}

/**
 * Adds a movie ID if it isn't already saved (no duplicates).
 * @param {number|string} movieId
 */
export function addFavorite(movieId) {
  const id = String(movieId);
  const ids = readFavoriteIds();

  if (!ids.includes(id)) {
    ids.push(id);
    writeFavoriteIds(ids);
  }
}

/**
 * @param {number|string} movieId
 */
export function removeFavorite(movieId) {
  const id = String(movieId);
  writeFavoriteIds(readFavoriteIds().filter((existingId) => existingId !== id));
}

/**
 * Adds the movie if it isn't favorited, removes it if it is.
 * @param {number|string} movieId
 * @returns {boolean} the new favorited state (true = now a favorite)
 */
export function toggleFavorite(movieId) {
  const id = String(movieId);

  if (isFavorite(id)) {
    removeFavorite(id);
    return false;
  }

  addFavorite(id);
  return true;
}

/*
 * DATA FLOW / STORAGE STRUCTURE — see the explanation at the end of
 * the chat response for the full picture. Short version: one
 * localStorage key ('moviehub:favorites') holding a JSON array of ID
 * strings, e.g. '["603","155","27205"]'. Nothing else is stored here.
 */

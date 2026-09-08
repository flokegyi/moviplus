/**
 * api.js
 * ------
 * ALL communication with TMDB (The Movie Database) lives in this file.
 * No other file in the app makes a fetch() call or knows a TMDB URL —
 * ui.js and app.js only ever see the four exported functions below,
 * and the clean movie objects they return.
 *
 * Internal movie shape returned by every function here (unchanged
 * since the Phase 3 mock version, so the rest of the app didn't need
 * to change):
 *   {
 *     id: number,
 *     title: string,
 *     rating: number,        // 0–10
 *     releaseDate: string,   // 'YYYY-MM-DD' or ''
 *     runtime: number|null,  // minutes, only present from getMovieDetails()
 *     genres: string[],
 *     overview: string,
 *     posterUrl: string,
 *     backdropUrl: string,
 *     trailerKey: string|null // YouTube video id, only present from getMovieDetails()
 *   }
 *
 * getPopularMovies() and searchMovies() return one extra layer around
 * that: { movies: object[], page: number, totalPages: number } —
 * needed so Load More knows whether another page exists. The other
 * functions (getTrendingMovies, getMovieDetails) are unaffected and
 * still return exactly what they always did.
 */

/* =========================================================
   CONFIGURATION — this is the ONLY place in the app that
   needs to know about TMDB credentials or URLs.

   How to get your token:
     1. Create a free account: https://www.themoviedb.org/signup
     2. Go to Settings -> API, and request an API key
        (approved instantly for personal/educational use).
     3. On that page, copy the "API Read Access Token" — the
        long string starting with "eyJ...". NOT the shorter v3
        API Key. Paste it below.

   Note: this is a front-end-only app with no server, so this
   token is visible to anyone who opens dev tools / the network
   tab — the same as any client-side-only project. That's a
   known, accepted limitation at this stage (see Phase 1 notes).
   A backend proxy would be the fix if that ever matters.
   ========================================================= */
const TMDB_ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiI3MThmYjQ4YzllNDI2M2RhMGFiMDM5ODEwY2U2MGRlYSIsIm5iZiI6MTc4Njg4OTQ3MC4yMTgsInN1YiI6IjZhODFjNGZlMzYxYTk4ZTY1NDcyYjlkMCIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.tROpQ6L9vezbC0DSv_H1MENXvhWhDNwSONuB4seP934';
const BASE_URL = 'https://api.themoviedb.org/3';
const IMAGE_BASE_URL = 'https://image.tmdb.org/t/p';
const POSTER_SIZE = 'w500';
const BACKDROP_SIZE = 'w1280';

// Shown for movies TMDB has no artwork for, so <img> never breaks.
export const FALLBACK_POSTER_URL = 'https://placehold.co/400x600/1d2330/9aa1b4?text=No+Poster';
const FALLBACK_BACKDROP_URL = 'https://placehold.co/1280x480/12151f/9aa1b4?text=No+Backdrop';

if (!TMDB_ACCESS_TOKEN || TMDB_ACCESS_TOKEN.startsWith('PASTE_')) {
  console.warn(
    '[api.js] TMDB_ACCESS_TOKEN is not set yet. Add your token near the top of js/api.js — see the comment above this line.'
  );
}

/* =========================================================
   Low-level request helper
   Every single network call in this app goes through here.
   ========================================================= */

/**
 * Builds the URL, attaches auth, performs the request, and turns any
 * failure (network-level or HTTP-level) into a descriptive Error.
 * @param {string} endpoint - e.g. '/movie/popular'
 * @param {Record<string, string|number|boolean>} params - query params
 * @returns {Promise<any>} parsed JSON body
 */
async function fetchFromTMDB(endpoint, params = {}) {
  const url = new URL(`${BASE_URL}${endpoint}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  });

  let response;
  try {
    response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${TMDB_ACCESS_TOKEN}`,
        accept: 'application/json',
      },
    });
  } catch (networkError) {
    // fetch() itself only rejects for network-level problems: offline,
    // DNS failure, blocked by the browser, etc.
    throw new Error('Could not reach TMDB. Check your internet connection.');
  }

  if (!response.ok) {
    let message = `TMDB request failed (HTTP ${response.status}).`;

    if (response.status === 401) {
      message = 'TMDB rejected the request: invalid or missing API token. Check TMDB_ACCESS_TOKEN in api.js.';
    } else if (response.status === 404) {
      message = 'The requested movie or resource was not found.';
    } else if (response.status === 429) {
      message = 'Too many requests to TMDB right now. Please wait a moment and try again.';
    } else {
      try {
        const errorBody = await response.json();
        if (errorBody && errorBody.status_message) {
          message = errorBody.status_message;
        }
      } catch {
        // Response body wasn't JSON — stick with the generic message above.
      }
    }

    throw new Error(message);
  }

  return response.json();
}

/* =========================================================
   Genre lookup (id -> name)
   List endpoints (trending/popular/search) only return numeric
   genre_ids. This is fetched once and memoized so every list
   call can resolve names without repeating the request.
   ========================================================= */

let genreMapPromise = null;

async function getGenreMap() {
  if (!genreMapPromise) {
    genreMapPromise = fetchFromTMDB('/genre/movie/list')
      .then((data) => {
        const map = new Map();
        data.genres.forEach((genre) => map.set(genre.id, genre.name));
        return map;
      })
      .catch((error) => {
        // A failed genre lookup shouldn't take down movie loading —
        // fall back to an empty map (movies just show no genre tags),
        // and allow a retry on the next call instead of caching the failure.
        console.error('[api.js] Failed to load genre list, continuing without genre names:', error.message);
        genreMapPromise = null;
        return new Map();
      });
  }
  return genreMapPromise;
}

/* =========================================================
   Shape transform: TMDB's raw JSON -> our internal movie shape
   ========================================================= */

/**
 * @param {object} raw - a raw movie object from any TMDB endpoint
 * @param {Map<number,string>|null} genreMap - required only when `raw`
 *   has `genre_ids` instead of a full `genres` array (list endpoints)
 */
function normalizeMovie(raw, genreMap) {
  const genres = Array.isArray(raw.genres)
    ? raw.genres.map((genre) => genre.name)
    : (raw.genre_ids || []).map((id) => genreMap?.get(id)).filter(Boolean);

  return {
    id: raw.id,
    title: raw.title || 'Untitled',
    rating: typeof raw.vote_average === 'number' ? raw.vote_average : 0,
    releaseDate: raw.release_date || '',
    runtime: typeof raw.runtime === 'number' ? raw.runtime : null,
    genres,
    overview: raw.overview || 'No overview available.',
    posterUrl: raw.poster_path
      ? `${IMAGE_BASE_URL}/${POSTER_SIZE}${raw.poster_path}`
      : FALLBACK_POSTER_URL,
    backdropUrl: raw.backdrop_path
      ? `${IMAGE_BASE_URL}/${BACKDROP_SIZE}${raw.backdrop_path}`
      : FALLBACK_BACKDROP_URL,
    // raw.videos only exists when the request used append_to_response=videos
    // (getMovieDetails only) — null for anything from a list endpoint.
    trailerKey: selectBestTrailer(raw.videos),
  };
}

/**
 * Picks the best YouTube trailer from a TMDB /movie/{id}?append_to_response=videos
 * response: YouTube + type "Trailer" only, preferring one flagged official.
 * @param {{results?: object[]}|undefined} videosData - raw.videos, or undefined
 *   if this movie object didn't come from a request that appended videos
 * @returns {string|null} the YouTube video key, or null if none qualify
 */
function selectBestTrailer(videosData) {
  if (!videosData || !Array.isArray(videosData.results)) return null;

  const trailers = videosData.results.filter(
    (video) => video.site === 'YouTube' && video.type === 'Trailer'
  );
  if (trailers.length === 0) return null;

  const official = trailers.find((video) => video.official === true);
  return (official || trailers[0]).key;
}

/* =========================================================
   Public API — the only functions the rest of the app uses
   ========================================================= */

/**
 * @param {number} page
 * @returns {Promise<object[]>}
 */
export async function getTrendingMovies(page = 1) {
  try {
    const [data, genreMap] = await Promise.all([
      fetchFromTMDB('/trending/movie/week', { page }),
      getGenreMap(),
    ]);
    return data.results.map((movie) => normalizeMovie(movie, genreMap));
  } catch (error) {
    console.error('[api.js] getTrendingMovies failed:', error.message);
    throw error; // let the caller decide how to show this to the user
  }
}

/**
 * @param {number} page
 * @returns {Promise<{movies: object[], page: number, totalPages: number}>}
 */
export async function getPopularMovies(page = 1) {
  try {
    const [data, genreMap] = await Promise.all([
      fetchFromTMDB('/movie/popular', { page }),
      getGenreMap(),
    ]);
    return {
      movies: data.results.map((movie) => normalizeMovie(movie, genreMap)),
      page: data.page,
      totalPages: data.total_pages,
    };
  } catch (error) {
    console.error('[api.js] getPopularMovies failed:', error.message);
    throw error;
  }
}

/**
 * @param {string} query
 * @param {number} page
 * @returns {Promise<{movies: object[], page: number, totalPages: number}>}
 */
export async function searchMovies(query, page = 1) {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return { movies: [], page: 1, totalPages: 0 };

  try {
    const [data, genreMap] = await Promise.all([
      fetchFromTMDB('/search/movie', { query: trimmedQuery, page, include_adult: false }),
      getGenreMap(),
    ]);
    return {
      movies: data.results.map((movie) => normalizeMovie(movie, genreMap)),
      page: data.page,
      totalPages: data.total_pages,
    };
  } catch (error) {
    console.error('[api.js] searchMovies failed:', error.message);
    throw error;
  }
}

/**
 * @param {number|string} movieId
 * @returns {Promise<object>}
 */
export async function getMovieDetails(movieId) {
  try {
    const data = await fetchFromTMDB(`/movie/${movieId}`, { append_to_response: 'videos' });
    // The details endpoint already returns named genres directly,
    // so no genre map lookup is needed here.
    return normalizeMovie(data, null);
  } catch (error) {
    console.error('[api.js] getMovieDetails failed:', error.message);
    throw error;
  }
}

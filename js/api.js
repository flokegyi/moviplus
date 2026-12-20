/**
 * api.js
 * ------
 * ALL communication with TMDB (The Movie Database) lives in this file.
 * No other file in the app makes a fetch() call or knows a TMDB URL.
 * The UI uses normalized movie objects and a shared genre lookup.
 *
 * Internal movie shape returned by the movie endpoints:
 *   {
 *     id: number,
 *     title: string,
 *     rating: number,        // 0–10
 *     popularity: number,
 *     genreIds: number[],
 *     releaseDate: string,   // 'YYYY-MM-DD' or ''
 *     runtime: number|null,  // minutes, only present from getMovieDetails()
 *     genres: string[],
 *     overview: string,
 *     posterUrl: string,
 *     backdropUrl: string|null,
 *     hasDetails?: boolean,
 *     trailerKey: string|null // YouTube video id, only present from getMovieDetails()
 *   }
 *
 * getMoviePage() returns movies and pagination metadata for browsing
 * and title searches.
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

export const FALLBACK_POSTER_URL = new URL('../assets/poster-placeholder.svg', import.meta.url).href;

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
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>} parsed JSON body
 */
async function fetchFromTMDB(endpoint, params = {}, signal) {
  const url = new URL(`${BASE_URL}${endpoint}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  });

  let response;
  // A stalled response should reach the same retry UI as a network error.
  const timeout = AbortSignal.timeout?.(15000);
  const requestSignal = signal && timeout && AbortSignal.any
    ? AbortSignal.any([signal, timeout])
    : signal ?? timeout;
  try {
    response = await fetch(url, {
      signal: requestSignal,
      headers: {
        Authorization: `Bearer ${TMDB_ACCESS_TOKEN}`,
        accept: 'application/json',
      },
    });
  } catch (networkError) {
    if (signal?.aborted) throw networkError;
    if (timeout?.aborted) throw new Error('TMDB took too long to respond. Please try again.');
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

export async function getGenreMap() {
  if (!genreMapPromise) {
    genreMapPromise = fetchFromTMDB('/genre/movie/list')
      .then((data) => {
        if (!data.genres?.length) throw new Error('No genres returned.');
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
    popularity: raw.popularity ?? 0,
    genreIds: raw.genre_ids ?? raw.genres?.map((genre) => genre.id) ?? [],
    releaseDate: raw.release_date || '',
    runtime: typeof raw.runtime === 'number' ? raw.runtime : null,
    genres,
    overview: raw.overview || 'No overview available.',
    posterUrl: raw.poster_path
      ? `${IMAGE_BASE_URL}/${POSTER_SIZE}${raw.poster_path}`
      : FALLBACK_POSTER_URL,
    backdropUrl: raw.backdrop_path
      ? `${IMAGE_BASE_URL}/${BACKDROP_SIZE}${raw.backdrop_path}`
      : null,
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

// Apply discovery options on TMDB before pagination. Title search is a
// separate endpoint and does not support genre, rating or sort options.
export async function getMoviePage({ query, genre, year, rating, sort }, page = 1, signal) {
  let endpoint = '/movie/popular';
  const params = { page };
  if (query) {
    endpoint = '/search/movie';
    params.query = query;
    params.primary_release_year = year;
    params.include_adult = false;
  } else if (genre || year || rating || sort) {
    endpoint = '/discover/movie';
    params.include_adult = false;
    params.with_genres = genre;
    params.primary_release_year = year;
    params['vote_average.gte'] = rating;
    params.sort_by = sort || 'popularity.desc';
    if (sort === 'primary_release_date.desc') {
      // "Newest first" should start with releases, not distant future dates.
      params['primary_release_date.lte'] = new Date().toISOString().slice(0, 10);
    }
  }

  const [data, genreMap] = await Promise.all([
    fetchFromTMDB(endpoint, params, signal),
    getGenreMap(),
  ]);
  if (!Array.isArray(data?.results) || data.page !== page ||
      !Number.isInteger(data.total_pages) || data.total_pages < 0) {
    throw new Error('Could not read the movie list. Please try again.');
  }
  return {
    movies: data.results.map((movie) => normalizeMovie(movie, genreMap)),
    page: data.page,
    totalPages: Math.min(data.total_pages, 500),
    truncated: data.total_pages > 500,
    totalResults: data.total_results,
  };
}

// Preserve TMDB's ranking. Only fall back to similar titles when a successful
// response has no usable recommendations, so network failures can be retried.
export async function getMovieRecommendations(movieId, signal) {
  for (const source of ['recommendations', 'similar']) {
    const data = await fetchFromTMDB(`/movie/${movieId}/${source}`, {}, signal);
    if (!Array.isArray(data?.results)) throw new Error('Invalid recommendation list.');
    const seen = new Set([String(movieId)]);
    const results = data.results.filter(movie => {
      if (!movie?.id || movie.adult || seen.has(String(movie.id))) return false;
      seen.add(String(movie.id));
      return true;
    });
    if (results.length) {
      const genres = await getGenreMap();
      return results.map(movie => normalizeMovie(movie, genres));
    }
  }
  return [];
}

/**
 * @param {number|string} movieId
 * @param {AbortSignal} [signal]
 * @returns {Promise<object>}
 */
export async function getMovieDetails(movieId, signal) {
  try {
    const data = await fetchFromTMDB(`/movie/${movieId}`, { append_to_response: 'videos' }, signal);
    if (!data?.id) throw new Error('Could not read the movie details. Please try again.');
    // The details endpoint already returns named genres directly,
    // so no genre map lookup is needed here.
    return { ...normalizeMovie(data, null), hasDetails: true };
  } catch (error) {
    if (!signal?.aborted) console.error('[api.js] getMovieDetails failed:', error.message);
    throw error;
  }
}

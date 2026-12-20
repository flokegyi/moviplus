import { FALLBACK_POSTER_URL } from './api.js';

const STORAGE_KEY = 'moviehub:recently-viewed';
const LIMIT = 20;

// Keep a small preview so restoring the row costs no extra TMDB requests.
// Never restore hasDetails or a trailer key. Opening a card refreshes both.
function preview(movie) {
  if (!Number.isSafeInteger(movie?.id) || movie.id <= 0 || typeof movie.title !== 'string') return null;
  const image = url => typeof url === 'string' && url.startsWith('https://image.tmdb.org/t/p/');
  return {
    id: movie.id,
    title: movie.title,
    releaseDate: typeof movie.releaseDate === 'string' ? movie.releaseDate : '',
    rating: Number.isFinite(movie.rating) ? movie.rating : 0,
    posterUrl: image(movie.posterUrl) ? movie.posterUrl : FALLBACK_POSTER_URL,
    backdropUrl: image(movie.backdropUrl) ? movie.backdropUrl : null,
    overview: typeof movie.overview === 'string' ? movie.overview : '',
    genreIds: Array.isArray(movie.genreIds) ? movie.genreIds.filter(Number.isSafeInteger) : [],
    genres: Array.isArray(movie.genres) ? movie.genres.filter(name => typeof name === 'string') : [],
  };
}

export function readRecentMovies() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    const unique = new Map();
    for (const entry of saved) {
      const movie = preview(entry);
      if (movie && !unique.has(movie.id)) unique.set(movie.id, movie);
      if (unique.size === LIMIT) break;
    }
    return [...unique.values()];
  } catch {
    return [];
  }
}

// The storage event fires in other tabs, including when browser data is cleared.
export function watchRecentMovies(onChange) {
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY || event.key === null) onChange(readRecentMovies());
  });
}

export function saveRecentMovies(movies) {
  const recent = movies.slice(0, LIMIT);
  try {
    if (recent.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(recent.map(preview)));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked or full. Keep the row working in this tab.
    console.warn('Could not save Recently Viewed on this device.');
  }
  return recent;
}

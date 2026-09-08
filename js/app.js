/**
 * app.js
 * ------
 * Application initialization and event handling. Holds all app
 * state (the movie cache) and is the only file that knows specific
 * DOM element IDs.
 *
 * Data flow:
 *   api.js (real TMDB calls) --> app.js (orchestration + state) --> ui.js (DOM)
 */

import { getTrendingMovies, getPopularMovies, searchMovies, getMovieDetails } from './api.js';
import { getFavoriteIds, toggleFavorite } from './favorites.js';
import {
  renderMovies,
  appendMovies,
  renderEmptyState,
  renderFavoritesEmptyState,
  renderLoadingState,
  renderErrorState,
  setSectionHeading,
  setGridListView,
  setFavoriteButtonState,
  setLoadMoreState,
  renderHero,
  setFeaturedMovie,
  setActiveHeroSlide,
  initModal,
  showModalLoading,
  openModal,
  showModalError,
  openTrailer,
  getModalMovieId,
  updateModalFavoriteState,
} from './ui.js';

// ---------- Element references ----------
const heroSection = document.getElementById('hero-section');
const trendingGrid = document.getElementById('trending-grid');
const popularGrid = document.getElementById('popular-grid');
const popularHeading = document.getElementById('popular-heading');
const loadMoreButton = document.getElementById('load-more-btn');
const favoritesGrid = document.getElementById('favorites-grid');
const favoritesHeading = document.getElementById('favorites-heading');
const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('search-input');

// ---------- Application state ----------
// Every movie currently rendered anywhere on the page, keyed by id
// (as a string, since dataset values are always strings). Used as a
// fallback if a card's detail fetch fails, so the modal can still
// open with the summary data we already have.
const movieCache = new Map();

function cacheMovies(movies) {
  movies.forEach((movie) => movieCache.set(String(movie.id), movie));
}

// ---------- Pagination (Load More) ----------
// Popular and Search share the same grid and the same Load More
// button, so only one of these two page counters is ever "active" —
// whichever popularResultsMode currently reflects. Each is tracked
// separately, as required, and reset to page 1 whenever its section
// is freshly loaded (loadPopular / a new search) — only "Load More"
// itself ever increments them.
let popularPage = 1;
let popularTotalPages = 1;
let searchPage = 1;
let searchTotalPages = 1;
let activeSearchQuery = '';
let popularResultsMode = 'popular'; // 'popular' | 'search'
let isLoadingMore = false;

function updateLoadMoreVisibility() {
  const page = popularResultsMode === 'search' ? searchPage : popularPage;
  const totalPages = popularResultsMode === 'search' ? searchTotalPages : popularTotalPages;
  setLoadMoreState(loadMoreButton, page >= totalPages ? 'hidden' : 'idle');
}

async function handleLoadMoreClick() {
  if (isLoadingMore) return; // prevent duplicate requests/clicks while loading

  isLoadingMore = true;
  setLoadMoreState(loadMoreButton, 'loading');

  // Captured now, checked again after the await — if the user starts
  // a new search (or clears one) while this request is in flight, a
  // late response should be discarded rather than appended to
  // whatever context is now showing.
  const requestedMode = popularResultsMode;
  const requestedQuery = activeSearchQuery;

  try {
    if (requestedMode === 'search') {
      const { movies, page, totalPages } = await searchMovies(requestedQuery, searchPage + 1);
      if (popularResultsMode === requestedMode && activeSearchQuery === requestedQuery) {
        cacheMovies(movies);
        appendMovies(movies, popularGrid);
        searchPage = page;
        searchTotalPages = totalPages;
      }
    } else {
      const { movies, page, totalPages } = await getPopularMovies(popularPage + 1);
      if (popularResultsMode === requestedMode) {
        cacheMovies(movies);
        appendMovies(movies, popularGrid);
        popularPage = page;
        popularTotalPages = totalPages;
      }
    }
  } catch (error) {
    // Keep whatever's already rendered — Load More should never wipe
    // out movies that loaded successfully. Just let them try again.
    console.error('[app.js] Load More failed:', error.message);
  } finally {
    isLoadingMore = false;
    updateLoadMoreVisibility();
  }
}

// ---------- Loading movies ----------

async function loadTrending() {
  renderLoadingState(trendingGrid, 6);
  try {
    const movies = await getTrendingMovies();
    cacheMovies(movies);
    renderMovies(movies, trendingGrid);
    renderHero(movies, heroSection); // same fetch powers both — no duplicate call
  } catch (error) {
    renderErrorState(trendingGrid, error.message, loadTrending);
  }
}

async function loadPopular() {
  setGridListView(popularGrid, false);
  renderLoadingState(popularGrid, 10);
  setLoadMoreState(loadMoreButton, 'hidden');
  popularResultsMode = 'popular';

  try {
    const { movies, page, totalPages } = await getPopularMovies();
    cacheMovies(movies);
    renderMovies(movies, popularGrid);
    popularPage = page;
    popularTotalPages = totalPages;
    updateLoadMoreVisibility();
  } catch (error) {
    renderErrorState(popularGrid, error.message, loadPopular);
  }
}

/**
 * Renders the Favorites section from whatever's saved in localStorage.
 * Cache-first: any favorited movie already in movieCache (e.g. you
 * just toggled it, or browsed it earlier this session) renders
 * immediately with no network call and no loading flash. Only IDs
 * we've genuinely never fetched (typically: right after a page
 * refresh) trigger a real request.
 */
async function loadFavorites() {
  const ids = getFavoriteIds();

  if (ids.length === 0) {
    setSectionHeading(favoritesHeading, 'Favorites');
    renderFavoritesEmptyState(favoritesGrid);
    return;
  }

  setSectionHeading(favoritesHeading, `Favorites (${ids.length})`);

  const cachedMovies = ids.map((id) => movieCache.get(id)).filter(Boolean);
  const missingIds = ids.filter((id) => !movieCache.has(id));

  if (cachedMovies.length > 0) {
    renderMovies(cachedMovies, favoritesGrid);
  } else {
    renderLoadingState(favoritesGrid, ids.length);
  }

  if (missingIds.length === 0) return; // everything was already cached

  // allSettled (not all) — one bad favorite shouldn't blank out the
  // rest that fetched successfully.
  const results = await Promise.allSettled(missingIds.map((id) => getMovieDetails(id)));
  const fetchedMovies = results
    .filter((result) => result.status === 'fulfilled')
    .map((result) => result.value);

  if (fetchedMovies.length === 0 && cachedMovies.length === 0) {
    renderErrorState(favoritesGrid, 'Could not load your favorites right now.', loadFavorites);
    return;
  }

  cacheMovies(fetchedMovies);
  // Re-render in the original favorited order now that everything's available.
  const allMovies = ids.map((id) => movieCache.get(id)).filter(Boolean);
  renderMovies(allMovies, favoritesGrid);
}

// ---------- Search ----------

/**
 * Runs a search against the current input value and updates the
 * Popular section (reused as the results area) with the outcome.
 * Triggered only by explicit submit — Enter or the search button,
 * both of which fire the form's "submit" event (see init() below).
 * No debounce needed since this never runs on every keystroke.
 */
async function performSearch() {
  const query = searchInput.value.trim();

  if (!query) {
    setSectionHeading(popularHeading, 'Popular Movies');
    await loadPopular();
    return;
  }

  setSectionHeading(popularHeading, `Searching for "${query}"…`);
  setGridListView(popularGrid, true);
  renderLoadingState(popularGrid, 8);
  setLoadMoreState(loadMoreButton, 'hidden');
  popularHeading.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    const { movies: results, page, totalPages } = await searchMovies(query);

    if (results.length === 0) {
      setSectionHeading(popularHeading, `No results for "${query}"`);
      renderEmptyState(popularGrid, query);
      return;
    }

    cacheMovies(results);
    const resultWord = results.length === 1 ? 'result' : 'results';
    setSectionHeading(popularHeading, `Search results for "${query}" (${results.length} ${resultWord})`);
    renderMovies(results, popularGrid);

    activeSearchQuery = query;
    popularResultsMode = 'search';
    searchPage = page;
    searchTotalPages = totalPages;
    updateLoadMoreVisibility();
  } catch (error) {
    setSectionHeading(popularHeading, `Search results for "${query}"`);
    renderErrorState(popularGrid, error.message, performSearch);
  }
}

function handleSearchSubmit(event) {
  event.preventDefault(); // stop the native page-reload submit
  performSearch();
}

/**
 * Reacts only when the field becomes empty — backspacing it out, or
 * the native "x" clear button on a type="search" input — so clearing
 * the search reverts to Popular right away without needing an
 * explicit submit. Non-empty typing is ignored here; that's what
 * pressing Enter or the search button is for.
 */
function handleSearchFieldCleared() {
  if (searchInput.value.trim() === '') {
    performSearch();
  }
}

// ---------- Favorites ----------

/**
 * Updates every currently-rendered card for a given movie (it could
 * be visible in Trending, Popular, and Favorites at once).
 * @param {string} movieId
 * @param {boolean} isFav
 */
function syncFavoriteButtonsForMovie(movieId, isFav) {
  document.querySelectorAll(`.movie-card[data-movie-id="${movieId}"] .favorite-button`).forEach((btn) => {
    setFavoriteButtonState(btn, isFav);
  });
}

/**
 * The single place a favorite gets toggled, regardless of whether the
 * click came from a grid card or the modal — keeps every visible
 * instance of that movie (cards + modal + the Favorites section
 * itself) in sync with the one localStorage write.
 * @param {string} movieId
 */
async function applyFavoriteToggle(movieId) {
  const isNowFavorite = toggleFavorite(movieId);

  syncFavoriteButtonsForMovie(movieId, isNowFavorite);

  if (getModalMovieId() === String(movieId)) {
    updateModalFavoriteState(isNowFavorite);
  }

  await loadFavorites();
}

function handleModalFavoriteToggle() {
  const id = getModalMovieId();
  if (id) applyFavoriteToggle(id);
}

// ---------- Card click / keyboard handling ----------
// One listener per grid (event delegation) instead of one per card.

/**
 * Opens the details modal for any movie id — used by card clicks,
 * and by the hero's "View Details"/"Watch Trailer" buttons. This is
 * the one place that fetches details + falls back to cached data on
 * failure; nothing about the existing card-click behavior changes.
 * @param {string} id
 * @param {{autoplayTrailer?: boolean}} [options]
 */
async function openMovieDetails(id, { autoplayTrailer = false } = {}) {
  const cachedMovie = movieCache.get(id);

  showModalLoading();

  try {
    // Fetch the full record (guaranteed genre names, freshest data,
    // and runtime/trailer — which only the details endpoint returns)
    // rather than relying only on the summary data from the list view.
    const details = await getMovieDetails(id);
    movieCache.set(id, details);
    openModal(details);
    if (autoplayTrailer && details.trailerKey) {
      openTrailer(details.trailerKey);
    }
  } catch (error) {
    console.error('[app.js] getMovieDetails failed, falling back to cached data:', error.message);
    if (cachedMovie) {
      openModal(cachedMovie);
      if (autoplayTrailer && cachedMovie.trailerKey) {
        openTrailer(cachedMovie.trailerKey);
      }
    } else {
      showModalError(error.message, () => openMovieDetails(id, { autoplayTrailer }));
    }
  }
}

function openMovieFromCard(card) {
  return openMovieDetails(card.dataset.movieId);
}

function handleGridClick(event) {
  const favoriteButton = event.target.closest('.favorite-button');
  if (favoriteButton) {
    const card = favoriteButton.closest('.movie-card');
    if (card) applyFavoriteToggle(card.dataset.movieId);
    return; // don't also open the modal
  }

  const card = event.target.closest('.movie-card');
  if (card) {
    openMovieFromCard(card);
  }
}

function handleGridKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  // The favorite button is a real <button> — it handles its own
  // Enter/Space activation natively. Let it, rather than also
  // triggering the card's "open modal" handler below.
  if (event.target.closest('.favorite-button')) return;

  const card = event.target.closest('.movie-card');
  if (!card) return;

  event.preventDefault(); // stop the page from scrolling on Space
  openMovieFromCard(card);
}

// ---------- Hero ----------

/**
 * Clicking a slide re-features that movie. The clicked movie is
 * already in movieCache (it came from the same getTrendingMovies()
 * call that populated the slider), so this is instant — no fetch.
 */
function handleHeroSliderClick(event) {
  const slide = event.target.closest('.hero-slide');
  if (!slide) return;

  const movie = movieCache.get(slide.dataset.movieId);
  if (!movie) return;

  setFeaturedMovie(heroSection, movie);
  setActiveHeroSlide(heroSection, movie.id);
}

function getFeaturedMovieId() {
  const info = heroSection.querySelector('#hero-info');
  return info.dataset.movieId || null;
}

function handleHeroTrailerClick() {
  const id = getFeaturedMovieId();
  if (id) openMovieDetails(id, { autoplayTrailer: true });
}

function handleHeroDetailsClick() {
  const id = getFeaturedMovieId();
  if (id) openMovieDetails(id);
}

// ---------- Initialization ----------

function init() {
  initModal(handleModalFavoriteToggle);

  loadTrending();
  loadFavorites();
  loadPopular();

  heroSection.querySelector('#hero-slider').addEventListener('click', handleHeroSliderClick);
  heroSection.querySelector('#hero-trailer-button').addEventListener('click', handleHeroTrailerClick);
  heroSection.querySelector('#hero-details-button').addEventListener('click', handleHeroDetailsClick);

  loadMoreButton.addEventListener('click', handleLoadMoreClick);

  searchForm.addEventListener('submit', handleSearchSubmit);
  searchInput.addEventListener('input', handleSearchFieldCleared);

  trendingGrid.addEventListener('click', handleGridClick);
  popularGrid.addEventListener('click', handleGridClick);
  favoritesGrid.addEventListener('click', handleGridClick);
  trendingGrid.addEventListener('keydown', handleGridKeydown);
  popularGrid.addEventListener('keydown', handleGridKeydown);
  favoritesGrid.addEventListener('keydown', handleGridKeydown);
}

document.addEventListener('DOMContentLoaded', init);

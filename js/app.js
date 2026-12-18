/**
 * app.js
 * ------
 * Application initialization, events, movie cache and active results.
 *
 * Data flow:
 *   api.js (real TMDB calls) --> app.js (orchestration + state) --> ui.js (DOM)
 */

import { getTrendingMovies, getGenreMap, getMoviePage, getMovieDetails } from './api.js';
import { getFavoriteIds, toggleFavorite } from './favorites.js';
import {
  renderMovies,
  appendMovies,
  renderEmptyState,
  renderFavoritesEmptyState,
  renderLoadingState,
  renderErrorState,
  setSectionHeading,
  populateYears,
  populateGenres,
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
const popularSection = document.getElementById('popular');
const filterForm = document.getElementById('movie-filters');
const filterSummary = document.getElementById('filter-summary');
const retryGenresButton = document.getElementById('retry-genres');
const resetFiltersButton = document.getElementById('reset-filters');
const backToFiltersButton = document.getElementById('back-to-filters');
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

// ---------- Movie discovery, search and pagination ----------

let activeResults;

async function loadGenres() {
  const restoreFocus = document.activeElement === retryGenresButton;
  retryGenresButton.disabled = true;
  const genres = await getGenreMap();
  populateGenres(filterForm.elements.genre, retryGenresButton, genres);
  retryGenresButton.disabled = false;
  if (restoreFocus && !filterForm.hidden && document.activeElement === document.body) {
    (genres.size ? filterForm.elements.genre : retryGenresButton).focus();
  }
}

// Each set of results owns its request, filters and page number. Changing a
// filter or search cancels that entire set, including a pending Load More.
function showResults(query = '') {
  activeResults?.controller.abort();
  const filters = Object.fromEntries(new FormData(filterForm));
  const filtered = !query && Object.values(filters).some(Boolean);
  activeResults = {
    options: query ? { query } : filters,
    filtered,
    controller: new AbortController(),
    page: 0,
    totalPages: 1,
    loading: false,
  };

  filterForm.hidden = Boolean(query);
  resetFiltersButton.hidden = !filtered;
  resetFiltersButton.disabled = !filtered;
  backToFiltersButton.hidden = !query;
  setGridListView(popularGrid, Boolean(query));
  const browseTitle = filtered ? 'Discover Movies' : 'Popular Movies';
  setSectionHeading(popularHeading, query ? `Search results for "${query}"` : browseTitle);
  filterSummary.textContent = '';
  loadNextPage();
}

async function loadNextPage() {
  const results = activeResults;
  if (results.loading || results.page >= results.totalPages) return;

  results.loading = true;
  const { signal } = results.controller;
  const { query } = results.options;
  const firstPage = results.page === 0;
  // Share the page's genre lookup on startup and after a failed lookup.
  if (filterForm.elements.genre.disabled && !retryGenresButton.disabled) loadGenres();
  if (firstPage) renderLoadingState(popularGrid, query ? 8 : 10);
  setLoadMoreState(loadMoreButton, firstPage ? 'hidden' : 'loading');

  try {
    const { movies, page, totalPages, totalResults } = await getMoviePage(
      results.options, results.page + 1, signal
    );
    if (signal.aborted) return;

    cacheMovies(movies);
    if (firstPage) {
      if (movies.length) renderMovies(movies, popularGrid);
      else renderEmptyState(popularGrid, query);
      if (query) {
        const count = totalResults ?? movies.length;
        const summary = count === 1 ? '1 result' : `${count.toLocaleString()} results`;
        setSectionHeading(popularHeading, `Search results for "${query}" (${summary})`);
      } else if (results.filtered && Number.isFinite(totalResults)) {
        filterSummary.textContent = totalResults === 1 ? '1 match' : `${totalResults.toLocaleString()} matches`;
      }
    } else {
      appendMovies(movies, popularGrid);
    }
    results.page = page;
    results.totalPages = movies.length ? totalPages : page;
    setLoadMoreState(loadMoreButton, page >= results.totalPages ? 'hidden' : 'idle');
  } catch (error) {
    if (signal.aborted) return;
    if (firstPage) renderErrorState(popularGrid, error.message, loadNextPage);
    else setLoadMoreState(loadMoreButton, 'retry');
  } finally {
    results.loading = false;
  }
}

function handleSearchSubmit(event) {
  event.preventDefault();
  showResults(searchInput.value.trim());
  popularSection.scrollIntoView({ block: 'start' });
}

function returnToFilters() {
  searchInput.value = '';
  showResults();
  popularHeading.focus({ preventScroll: true });
  popularSection.scrollIntoView({ block: 'start' });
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
  populateYears(filterForm.elements.year);
  showResults();

  heroSection.querySelector('#hero-slider').addEventListener('click', handleHeroSliderClick);
  heroSection.querySelector('#hero-trailer-button').addEventListener('click', handleHeroTrailerClick);
  heroSection.querySelector('#hero-details-button').addEventListener('click', handleHeroDetailsClick);

  // Changes apply immediately. Enter on a closed select must not reload the page.
  filterForm.addEventListener('submit', (event) => event.preventDefault());
  filterForm.addEventListener('change', () => showResults());
  retryGenresButton.addEventListener('click', loadGenres);
  resetFiltersButton.addEventListener('click', () => {
    filterForm.reset();
    showResults();
    filterForm.querySelector('select:enabled').focus();
  });
  backToFiltersButton.addEventListener('click', returnToFilters);
  document.querySelector('.nav-link[href="#popular"]').addEventListener('click', () => {
    if (activeResults.options.query) returnToFilters();
  });
  loadMoreButton.addEventListener('click', loadNextPage);

  searchForm.addEventListener('submit', handleSearchSubmit);
  searchInput.addEventListener('input', () => {
    if (!searchInput.value.trim() && activeResults.options.query) showResults();
  });

  trendingGrid.addEventListener('click', handleGridClick);
  popularGrid.addEventListener('click', handleGridClick);
  favoritesGrid.addEventListener('click', handleGridClick);
  trendingGrid.addEventListener('keydown', handleGridKeydown);
  popularGrid.addEventListener('keydown', handleGridKeydown);
  favoritesGrid.addEventListener('keydown', handleGridKeydown);
}

document.addEventListener('DOMContentLoaded', init);

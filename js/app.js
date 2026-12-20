/**
 * app.js
 * ------
 * Application initialization, events, movie cache and active results.
 *
 * Data flow:
 *   api.js (real TMDB calls) --> app.js (orchestration + state) --> ui.js (DOM)
 */

import { getTrendingMovies, getGenreMap, getMoviePage, getMovieDetails, getMovieRecommendations } from './api.js';
import { MovieSearch } from './search.js';
import { initSearchBox } from './search-box.js';
import { appendSkeletons, startResultsLoading } from './loading.js';
import { getFavoriteIds, toggleFavorite } from './favorites.js';
import { readRecentMovies, saveRecentMovies, watchRecentMovies } from './recent.js';
import { preferredGenres, rankPicks } from './personalized.js';
import {
  renderMovies,
  appendMovies,
  renderEmptyState,
  renderFavoritesEmptyState,
  renderErrorState,
  setSectionHeading,
  populateYears,
  populateGenres,
  setSearchSort,
  setGridListView,
  setFavoriteButtonState,
  setLoadMoreState,
  renderHero,
  setHeroLoading,
  showHeroError,
  setFeaturedMovie,
  setActiveHeroSlide,
  initModal,
  initPersonalized,
  initRecentlyViewed,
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
const searchProgress = document.getElementById('search-progress');
const searchCoverage = document.getElementById('search-coverage');
const includeMoreButton = document.getElementById('include-more');

// ---------- Application state ----------
// Show summaries immediately, but never overwrite a complete record with a
// shorter list response. Card dataset IDs are strings.
const movieCache = new Map();

function cacheMovies(movies) {
  for (const movie of movies) {
    const id = String(movie.id);
    if (movie.hasDetails || !movieCache.get(id)?.hasDetails) movieCache.set(id, movie);
  }
}

// ---------- Movie discovery, search and pagination ----------

let activeResults;
let browseFilters;
let searchBox;

async function loadGenres() {
  const restoreFocus = document.activeElement === retryGenresButton;
  retryGenresButton.disabled = true;
  const genres = await getGenreMap();
  populateGenres(filterForm.elements.genre, retryGenresButton, genres);
  retryGenresButton.disabled = false;
  if (restoreFocus && document.activeElement === document.body) {
    (genres.size ? filterForm.elements.genre : retryGenresButton).focus();
  }
}

// Each set of results owns its request, filters and page number. Changing a
// filter or search cancels that entire set, including a pending Load More.
function showResults(query = '', firstPage) {
  activeResults?.controller.abort();
  const previousSearch = activeResults?.search;
  if (query && !previousSearch) {
    browseFilters = Object.fromEntries(new FormData(filterForm));
    filterForm.reset();
    setSearchSort(filterForm.elements.sort, true);
  } else if (!query && previousSearch) {
    setSearchSort(filterForm.elements.sort, false);
    filterForm.reset();
    for (const [key, value] of Object.entries(browseFilters)) {
      filterForm.elements[key].value = value;
    }
  }

  const filters = Object.fromEntries(new FormData(filterForm));
  const filtered = Object.values(filters).some(Boolean);
  let search;
  if (query) {
    search = previousSearch?.query === query && previousSearch.year === filters.year
      ? previousSearch
      : new MovieSearch(query, filters.year, firstPage);
  }
  activeResults = {
    options: filters,
    search,
    keepCards: (previousSearch?.query ?? '') === query && !!popularGrid.querySelector('.movie-card'),
    filtered,
    controller: new AbortController(),
    page: 0,
    totalPages: 1,
    loading: false,
  };

  searchProgress.hidden = true;
  resetFiltersButton.hidden = !filtered;
  resetFiltersButton.disabled = !filtered;
  backToFiltersButton.hidden = !query;
  setGridListView(popularGrid, Boolean(query));
  const browseTitle = filtered ? 'Discover Movies' : 'Popular Movies';
  setSectionHeading(popularHeading, query ? `Search results for "${query}"` : browseTitle);
  filterSummary.textContent = '';
  loadNextPage();
}

// Filter changes use the submitted title, even if a new draft is in the input.
function applyFilters() {
  showResults(activeResults.search?.query);
}

function includeMoreResults() {
  activeResults.search.includeMore();
  applyFilters();
  popularHeading.focus({ preventScroll: true });
  popularSection.scrollIntoView({ block: 'start' });
}

async function loadNextPage() {
  const results = activeResults;
  if (results.loading) return;
  if (results.page >= results.totalPages) {
    if (results.moreToCheck) includeMoreResults();
    return;
  }

  results.loading = true;
  const { signal } = results.controller;
  const { search, options } = results;
  const query = search?.query;
  const firstPage = results.page === 0;
  // Share the page's genre lookup on startup and after a failed lookup.
  if (filterForm.elements.genre.disabled && !retryGenresButton.disabled) loadGenres();
  const loading = startResultsLoading(popularGrid, filterSummary, signal, {
    append: !firstPage,
    keepCards: results.keepCards,
  });
  setLoadMoreState(loadMoreButton, firstPage ? 'hidden' : 'loading');

  try {
    const nextPage = results.page + 1;
    const { movies, page, totalPages, totalResults, progress } = search
      ? await search.getPage(options, nextPage, signal, loading.report)
      : await getMoviePage(options, nextPage, signal);
    if (signal.aborted) return;

    loading.finish();
    cacheMovies(movies);
    if (firstPage) {
      if (movies.length) renderMovies(movies, popularGrid, query);
      else renderEmptyState(popularGrid, query, results.filtered, progress?.more);
      if (query || results.filtered) {
        const count = totalResults ?? movies.length;
        const summary = count === 1 ? '1 match' : `${count.toLocaleString()} matches`;
        filterSummary.textContent = progress ? `${summary} so far` : summary;
      }
      if (progress) {
        searchProgress.hidden = false;
        includeMoreButton.hidden = !progress.more;
        const total = Number.isFinite(progress.total) ? ` of ${progress.total.toLocaleString()}` : '';
        searchCoverage.textContent = progress.more
          ? `Checked ${progress.checked.toLocaleString()}${total} titles.`
          : 'TMDB search limit reached. Choose a year or a more specific title.';
      }
    } else {
      appendMovies(movies, popularGrid, query);
    }
    results.page = page;
    results.totalPages = movies.length ? totalPages : page;
    results.moreToCheck = progress?.more;
    const lastState = movies.length && progress?.more ? 'expand' : 'hidden';
    setLoadMoreState(loadMoreButton, page >= results.totalPages ? lastState : 'idle');
  } catch (error) {
    if (signal.aborted) return;
    loading.finish();
    if (firstPage) renderErrorState(popularGrid, error.message, loadNextPage);
    else setLoadMoreState(loadMoreButton, 'retry');
  } finally {
    results.loading = false;
  }
}

function handleSearchSubmit(query, firstPage) {
  showResults(query, firstPage);
  popularHeading.focus({ preventScroll: true });
  popularSection.scrollIntoView({ block: 'start' });
}

function returnToFilters() {
  searchBox.reset();
  showResults();
  popularHeading.focus({ preventScroll: true });
  popularSection.scrollIntoView({ block: 'start' });
}

// ---------- Loading movies ----------

async function loadTrending() {
  setHeroLoading(heroSection);
  trendingGrid.setAttribute('aria-busy', 'true');
  trendingGrid.replaceChildren();
  appendSkeletons(trendingGrid, 6);
  try {
    const movies = await getTrendingMovies();
    if (!movies.length) throw new Error('No trending movies available right now.');
    cacheMovies(movies);
    renderMovies(movies, trendingGrid);
    renderHero(movies, heroSection); // same fetch powers both — no duplicate call
  } catch (error) {
    showHeroError(heroSection, loadTrending);
    renderErrorState(trendingGrid, error.message, loadTrending);
  } finally {
    trendingGrid.setAttribute('aria-busy', 'false');
  }
}

let favoritesRequest = 0;

// ---------- Personalized discovery ----------

let personalized;
let picksRevision = 0;
let displayedPicks = '';
const genrePages = new Map();

// Reuse both pending and completed genre pages as the user's interests change.
// Only a genre and public discovery filters are sent to TMDB.
function getGenrePage(genre, page) {
  const key = `${genre}/${page}`;
  if (!genrePages.has(key)) {
    const request = getMoviePage({ genre, rating: 6 }, page).catch(error => {
      genrePages.delete(key);
      throw error;
    });
    genrePages.set(key, request);
  }
  return genrePages.get(key);
}

async function updatePersonalized() {
  const revision = ++picksRevision;
  const saved = [...new Set(getFavoriteIds())].reverse();
  const favorites = saved.map(id => movieCache.get(id)).filter(Boolean);
  if (!favorites.length && !recentMovies.length) {
    personalized.hide();
    displayedPicks = '';
    return;
  }

  const genres = await getGenreMap();
  if (revision !== picksRevision) return;
  const weights = preferredGenres(favorites, recentMovies, genres);
  const interests = [...weights.keys()];
  if (!interests.length) {
    personalized.hide();
    displayedPicks = '';
    return;
  }
  personalized.explain(interests.map(id => genres.get(id)).filter(Boolean), favorites.length, recentMovies.length);
  if (!displayedPicks) personalized.loading();

  const excluded = new Set(saved);
  for (const movie of recentMovies) excluded.add(String(movie.id));
  const results = await Promise.allSettled(interests.map(id => getGenrePage(id, 1)));
  if (revision !== picksRevision) return;
  const candidates = results.flatMap(result => result.status === 'fulfilled' ? result.value.movies : []);
  let picks = rankPicks(candidates, weights, excluded);
  // A user's existing rows can cover an entire first page for a niche genre.
  if (!picks.length) {
    const more = interests.filter((_, i) => results[i].value?.totalPages > 1);
    const next = await Promise.allSettled(more.map(id => getGenrePage(id, 2)));
    if (revision !== picksRevision) return;
    results.push(...next);
    picks = rankPicks(next.flatMap(result => result.status === 'fulfilled' ? result.value.movies : []), weights, excluded);
  }

  if (!picks.length) {
    displayedPicks = '';
    if (results.some(result => result.status === 'rejected')) personalized.showError(updatePersonalized);
    else personalized.hide();
    return;
  }
  const order = picks.map(movie => movie.id).join(',');
  if (displayedPicks === order) return;
  displayedPicks = order;
  cacheMovies(picks);
  personalized.show(picks);
  personalized.grid.scrollTo({ left: 0, behavior: 'instant' });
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
  const request = ++favoritesRequest;
  const ids = getFavoriteIds();
  updatePersonalized();
  favoritesGrid.setAttribute('aria-busy', 'false');

  if (ids.length === 0) {
    renderFavoritesEmptyState(favoritesGrid);
    return;
  }

  const cachedMovies = ids.map((id) => movieCache.get(id)).filter(Boolean);
  const missingIds = ids.filter((id) => !movieCache.has(id));

  renderMovies(cachedMovies, favoritesGrid);
  if (missingIds.length === 0) return;
  favoritesGrid.setAttribute('aria-busy', 'true');
  appendSkeletons(favoritesGrid, missingIds.length);

  // allSettled (not all) — one bad favorite shouldn't blank out the
  // rest that fetched successfully.
  const results = await Promise.allSettled(missingIds.map((id) => getMovieDetails(id)));
  if (request !== favoritesRequest) return;
  favoritesGrid.setAttribute('aria-busy', 'false');
  const fetchedMovies = results
    .filter((result) => result.status === 'fulfilled')
    .map((result) => result.value);

  cacheMovies(fetchedMovies);
  updatePersonalized();
  if (fetchedMovies.length === 0 && cachedMovies.length === 0) {
    renderErrorState(favoritesGrid, 'Could not load your favorites right now.', loadFavorites);
    return;
  }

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

// ---------- Recently viewed ----------

let recent;
let recentMovies;

function restoreRecentMovies(movies) {
  // Prefer newer results already fetched by this tab over saved previews.
  cacheMovies(movies.filter(movie => !movieCache.has(String(movie.id))));
  recentMovies = movies.map(movie => movieCache.get(String(movie.id)));
  recent.show(recentMovies);
  updatePersonalized();
}

function rememberMovie(movie) {
  recentMovies = saveRecentMovies([movie, ...recentMovies.filter(item => item.id !== movie.id)]);
  recent.show(recentMovies);
  recent.grid.scrollTo({ left: 0, behavior: 'instant' });
  updatePersonalized();
}

function clearRecentMovies() {
  recentMovies = saveRecentMovies([]);
  recent.hide();
  updatePersonalized();
  favoritesHeading.focus({ preventScroll: true });
}

function removeRecentMovie(card) {
  const index = recentMovies.findIndex(movie => String(movie.id) === card.dataset.movieId);
  if (index < 0) return;
  if (recentMovies.length === 1) return clearRecentMovies();
  const left = recent.grid.scrollLeft;
  recentMovies = saveRecentMovies(recentMovies.filter((_, i) => i !== index));
  recent.show(recentMovies);
  updatePersonalized();
  recent.grid.scrollTo({ left, behavior: 'instant' });
  const next = recent.grid.children[Math.min(index, recentMovies.length - 1)];
  next.querySelector('.recent-remove').focus({ preventScroll: true });
}

// ---------- Movie details and recommendations ----------

let detailsRequest;
let recommendations;
const recommendationIds = new Map();
const movieHistory = [];

async function loadModalRecommendations(id, signal) {
  if (!recommendationIds.has(id)) {
    recommendations.loading();
    let movies;
    try {
      movies = await getMovieRecommendations(id, signal);
    } catch {
      if (!signal.aborted) recommendations.showError(() => loadModalRecommendations(id, signal));
      return;
    }
    if (signal.aborted) return;
    cacheMovies(movies);
    recommendationIds.set(id, movies.map(movie => String(movie.id)));
  }
  recommendations.show(recommendationIds.get(id).map(movieId => movieCache.get(movieId)));
}

function closeMovieSession() {
  detailsRequest?.abort();
  movieHistory.length = 0;
}

function goBackToMovie() {
  const previous = movieHistory.pop();
  if (previous) openMovieDetails(previous.id, { restore: previous });
}

// Details and recommendations share a lifetime, but load and retry independently.
function openMovieDetails(id, { autoplayTrailer = false, restore } = {}) {
  detailsRequest?.abort();
  detailsRequest = new AbortController();
  const { signal } = detailsRequest;
  loadMovieDetails(id, autoplayTrailer, signal);
  loadModalRecommendations(id, signal);
  recommendations.navigate(movieHistory.length > 0, restore);
}

async function loadMovieDetails(id, autoplayTrailer, signal) {
  const cachedMovie = movieCache.get(id);
  let movie = cachedMovie;
  if (!movie?.hasDetails) {
    showModalLoading(cachedMovie);
    try {
      movie = await getMovieDetails(id, signal);
    } catch (error) {
      if (!signal.aborted) showModalError(cachedMovie, error.message, () => loadMovieDetails(id, autoplayTrailer, signal));
      return;
    }
    if (signal.aborted) return;
    movieCache.set(id, movie);
  }

  openModal(movie);
  if (autoplayTrailer) openTrailer(movie.trailerKey);
  else rememberMovie(movie);
}

function openMovieFromCard(card) {
  if (recommendations.grid.contains(card)) {
    movieHistory.push({
      id: getModalMovieId(),
      selected: card.dataset.movieId,
      ...recommendations.position(),
    });
  }
  return openMovieDetails(card.dataset.movieId);
}

function handleGridClick(event) {
  const card = event.target.closest('.movie-card');
  if (!card) return;
  if (event.target.closest('.favorite-button')) return applyFavoriteToggle(card.dataset.movieId);
  if (event.target.closest('.recent-remove')) return removeRecentMovie(card);
  openMovieFromCard(card);
}

function handleGridKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  // Native buttons handle Enter and Space themselves.
  if (event.target.closest('button')) return;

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
  recommendations = initModal(handleModalFavoriteToggle, closeMovieSession, goBackToMovie);
  personalized = initPersonalized();
  recent = initRecentlyViewed(clearRecentMovies);
  restoreRecentMovies(readRecentMovies());
  watchRecentMovies(restoreRecentMovies);

  loadTrending();
  loadFavorites();
  populateYears(filterForm.elements.year);
  showResults();

  heroSection.querySelector('#hero-slider').addEventListener('click', handleHeroSliderClick);
  heroSection.querySelector('#hero-trailer-button').addEventListener('click', handleHeroTrailerClick);
  heroSection.querySelector('#hero-details-button').addEventListener('click', handleHeroDetailsClick);

  // Changes apply immediately. Enter on a closed select must not reload the page.
  filterForm.addEventListener('submit', (event) => event.preventDefault());
  filterForm.addEventListener('change', applyFilters);
  includeMoreButton.addEventListener('click', includeMoreResults);
  retryGenresButton.addEventListener('click', loadGenres);
  resetFiltersButton.addEventListener('click', () => {
    filterForm.reset();
    applyFilters();
    filterForm.querySelector('select:enabled').focus();
  });
  backToFiltersButton.addEventListener('click', returnToFilters);
  document.querySelector('.nav-link[href="#popular"]').addEventListener('click', () => {
    if (activeResults.search) returnToFilters();
  });
  loadMoreButton.addEventListener('click', loadNextPage);

  searchBox = initSearchBox(searchForm, {
    onSearch: handleSearchSubmit,
    onMovie(movie) {
      cacheMovies([movie]);
      openMovieDetails(String(movie.id));
    },
    onClear() {
      if (activeResults.search) showResults();
    },
  });

  for (const grid of [trendingGrid, popularGrid, favoritesGrid, recommendations.grid, recent.grid, personalized.grid]) {
    grid.addEventListener('click', handleGridClick);
    grid.addEventListener('keydown', handleGridKeydown);
  }
}

document.addEventListener('DOMContentLoaded', init);

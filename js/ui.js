/**
 * ui.js
 * -----
 * Rendering and UI functions only — no data fetching, no application
 * state. Every function here takes data in and produces/updates DOM.
 *
 * Responsibilities in this file:
 *   - Rendering movie cards into a grid (using the <template> from index.html)
 *   - Showing an empty-results message inside a grid
 *   - Building, opening, and closing the movie details modal
 */

// Reused only as a fallback <img> src if a real poster URL 404s or
// fails to load at runtime. This is the one constant ui.js imports
// from api.js — no fetch calls or endpoints leak in either direction.
import { FALLBACK_POSTER_URL } from './api.js';

// Read-only check, same reasoning as the import above — ui.js never
// calls addFavorite/removeFavorite/toggleFavorite itself, it only
// needs to know how to *display* the current state.
import { isFavorite } from './favorites.js';

// ---------- Shared helpers ----------

/**
 * Formats a 'YYYY-MM-DD' string into something readable, e.g. 'Nov 14, 2025'.
 * Falls back gracefully if the date can't be parsed.
 * @param {string} dateString
 * @returns {string}
 */
function formatDate(dateString) {
  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) {
    return 'Release date unknown';
  }

  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC', // Preserve the selected release year for date-only values.
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

// ---------- Movie card rendering ----------

const cardTemplate = document.getElementById('movie-card-template');

/**
 * Updates a heading's text (e.g. "Popular Movies" -> a search-results
 * summary). Trivial on purpose — the point is that app.js never
 * touches .textContent directly; every DOM write stays in ui.js.
 * @param {HTMLElement} headingElement
 * @param {string} text
 */
export function setSectionHeading(headingElement, text) {
  headingElement.textContent = text;
}

export function populateYears(select) {
  for (let year = new Date().getFullYear(); year >= 1888; year--) {
    select.add(new Option(String(year), String(year)));
  }
}

export function populateGenres(select, retryButton, genres) {
  for (const [id, name] of genres) {
    select.add(new Option(name, String(id)));
  }
  select.disabled = genres.size === 0;
  select.hidden = genres.size === 0;
  retryButton.hidden = genres.size > 0;
}

export function setGridListView(gridElement, isListView) {
  gridElement.classList.toggle('movie-grid--list', isListView);
}

/**
 * Controls the Load More button's visibility/state:
 *   'hidden'  - no more pages; hides the whole .load-more-container
 *               (not just the button) so its margin doesn't leave a gap
 *   'loading' - a request is in flight; button disabled, text updated
 *   'idle'    - ready to be clicked again
 * Uses inline style.display rather than the `hidden` attribute —
 * .load-more-container sets `display: flex` in style.css, and author
 * CSS always beats the browser's default [hidden] rule (same reason
 * the modal's section-toggling uses inline styles too).
 * @param {HTMLElement} buttonEl
 * @param {'hidden'|'loading'|'idle'|'retry'} state
 */
export function setLoadMoreState(buttonEl, state) {
  const container = buttonEl.closest('.load-more-container');

  if (state === 'hidden') {
    if (container) container.style.display = 'none';
    return;
  }

  if (container) container.style.display = 'flex';
  buttonEl.disabled = state === 'loading';
  const labels = { loading: 'Loading…', retry: 'Retry loading more', idle: 'Load More' };
  buttonEl.textContent = labels[state];
}

/**
 * Updates a favorite-toggle button's visual state and accessibility
 * attributes. Shared by the grid card button and the modal's button —
 * both are just <button> elements with an inner icon span, so one
 * function handles both without duplicating this logic.
 * @param {HTMLElement} buttonEl
 * @param {boolean} isFav
 */
export function setFavoriteButtonState(buttonEl, isFav) {
  buttonEl.setAttribute('aria-pressed', String(isFav));
  buttonEl.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
  buttonEl.classList.toggle('favorite-button--active', isFav);

  const icon = buttonEl.querySelector('span[aria-hidden="true"]');
  if (icon) icon.textContent = isFav ? '♥' : '♡';

  const label = buttonEl.querySelector('.favorite-button__label');
  if (label) label.textContent = isFav ? 'Remove from Favorites' : 'Add to Favorites';
}

/**
 * Builds a single populated .movie-card element by cloning the
 * <template> already defined in index.html.
 * @param {object} movie
 * @returns {HTMLElement}
 */
function buildMovieCard(movie) {
  const clone = cardTemplate.content.cloneNode(true);
  const card = clone.querySelector('.movie-card');

  // Data + accessibility hooks for click/keyboard handling in app.js
  card.dataset.movieId = movie.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `View details for ${movie.title}`);

  const poster = clone.querySelector('.movie-poster');
  poster.src = movie.posterUrl;
  poster.alt = `${movie.title} poster`;
  poster.onerror = () => {
    poster.onerror = null; // avoid a retry loop if the fallback also fails
    poster.src = FALLBACK_POSTER_URL;
  };

  const rating = clone.querySelector('.movie-rating');
  rating.textContent = movie.rating.toFixed(1);
  rating.setAttribute('aria-label', `Rating: ${movie.rating.toFixed(1)} out of 10`);

  const favoriteButton = clone.querySelector('.favorite-button');
  setFavoriteButtonState(favoriteButton, isFavorite(movie.id));

  const title = clone.querySelector('.movie-title');
  title.textContent = movie.title;

  const releaseDate = clone.querySelector('.movie-release-date');
  releaseDate.textContent = formatDate(movie.releaseDate);

  return card;
}

/**
 * Clears a grid container and renders one card per movie into it.
 * @param {object[]} movies
 * @param {HTMLElement} gridElement
 */
export function renderMovies(movies, gridElement) {
  gridElement.innerHTML = '';
  appendMovies(movies, gridElement);
}

/**
 * Adds one card per movie to the END of a grid, without touching
 * whatever's already there. Used by Load More; renderMovies (above)
 * is just this with a clear-first step.
 * @param {object[]} movies
 * @param {HTMLElement} gridElement
 */
export function appendMovies(movies, gridElement) {
  const fragment = document.createDocumentFragment();
  movies.forEach((movie) => {
    fragment.appendChild(buildMovieCard(movie));
  });
  gridElement.appendChild(fragment);
}

/**
 * Clears a grid container and shows a "no results" message in its place.
 * Reuses the .state-message styles already defined in style.css.
 * Built with DOM methods (not innerHTML) so the query is never
 * inserted as raw HTML.
 * @param {HTMLElement} gridElement
 * @param {string} query
 */
export function renderEmptyState(gridElement, query) {
  gridElement.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'state-message state-message--empty';

  const icon = document.createElement('span');
  icon.className = 'state-message__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '🎬';

  const title = document.createElement('p');
  title.className = 'state-message__title';
  title.textContent = 'No movies found';

  const text = document.createElement('p');
  text.className = 'state-message__text';
  text.textContent = query
    ? `We couldn't find anything matching "${query}". Try a different title.`
    : 'Try a different genre, year or rating, or reset the filters.';

  wrapper.append(icon, title, text);
  gridElement.appendChild(wrapper);
}

/**
 * Clears a grid container and shows a "no favorites yet" message in
 * its place. Same pattern and styling as renderEmptyState, but with
 * its own copy — this isn't a search result, so it shouldn't read
 * like one.
 * @param {HTMLElement} gridElement
 */
export function renderFavoritesEmptyState(gridElement) {
  gridElement.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'state-message state-message--empty';

  const icon = document.createElement('span');
  icon.className = 'state-message__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '🤍';

  const title = document.createElement('p');
  title.className = 'state-message__title';
  title.textContent = 'No favorites yet';

  const text = document.createElement('p');
  text.className = 'state-message__text';
  text.textContent = 'Tap the heart on any movie to save it here.';

  wrapper.append(icon, title, text);
  gridElement.appendChild(wrapper);
}

// ---------- Hero ----------

const MAX_HERO_SLIDES = 5;

/**
 * Populates the hero with a featured movie and a small slider of a
 * few more candidates. All scoped queries are run inside the given
 * heroSection element (app.js owns the reference, same convention
 * as gridElement in renderMovies/renderLoadingState/etc.) rather
 * than a new module-level DOM lookup.
 * @param {object[]} movies - already-normalized movies (e.g. straight
 *   from getTrendingMovies() — reused as-is, no extra fetch)
 * @param {HTMLElement} heroSection
 */
export function renderHero(movies, heroSection) {
  if (!movies || movies.length === 0) return;

  const featured = movies.slice(0, MAX_HERO_SLIDES);
  setFeaturedMovie(heroSection, featured[0]);
  renderHeroSlider(heroSection, featured, featured[0].id);
}

/**
 * Updates the hero's main content to show one movie. Exported so
 * app.js can call it again when a slider slide is clicked, without
 * re-running renderHero's slide-list setup.
 * @param {HTMLElement} heroSection
 * @param {object} movie
 */
export function setFeaturedMovie(heroSection, movie) {
  heroSection.style.backgroundImage = `url(${movie.backdropUrl})`;

  heroSection.querySelector('#hero-info').dataset.movieId = movie.id;
  heroSection.querySelector('#hero-title').textContent = movie.title;
  heroSection.querySelector('#hero-rating').textContent = `★ ${movie.rating.toFixed(1)}`;
  heroSection.querySelector('#hero-release-date').textContent = formatDate(movie.releaseDate);
  heroSection.querySelector('#hero-overview').textContent = movie.overview;

  const genresContainer = heroSection.querySelector('#hero-genres');
  genresContainer.innerHTML = '';
  movie.genres.forEach((genre) => {
    // Reuses the modal's existing pill style rather than a new one.
    const pill = document.createElement('span');
    pill.className = 'modal__genre-pill';
    pill.textContent = genre;
    genresContainer.appendChild(pill);
  });

  heroSection.querySelector('#hero-trailer-button').style.display = 'inline-flex';
  heroSection.querySelector('#hero-details-button').style.display = 'inline-flex';
}

/**
 * (Re)builds the slider's slide buttons and marks one active.
 * @param {HTMLElement} heroSection
 * @param {object[]} movies
 * @param {number|string} activeId
 */
function renderHeroSlider(heroSection, movies, activeId) {
  const slider = heroSection.querySelector('#hero-slider');
  slider.innerHTML = '';

  movies.forEach((movie) => {
    const slide = document.createElement('button');
    slide.type = 'button';
    slide.className = 'hero-slide';
    slide.classList.toggle('hero-slide--active', String(movie.id) === String(activeId));
    slide.dataset.movieId = movie.id;
    slide.setAttribute('aria-label', `Feature ${movie.title}`);

    const poster = document.createElement('img');
    poster.className = 'hero-slide__poster';
    poster.src = movie.posterUrl;
    poster.alt = '';
    poster.loading = 'lazy';
    poster.onerror = () => {
      poster.onerror = null;
      poster.src = FALLBACK_POSTER_URL;
    };

    const title = document.createElement('span');
    title.className = 'hero-slide__title';
    title.textContent = movie.title;

    slide.append(poster, title);
    slider.appendChild(slide);
  });
}

/**
 * Updates just the active-highlight on the slider (the featured
 * content itself is updated separately via setFeaturedMovie).
 * @param {HTMLElement} heroSection
 * @param {number|string} activeId
 */
export function setActiveHeroSlide(heroSection, activeId) {
  heroSection.querySelectorAll('.hero-slide').forEach((slide) => {
    slide.classList.toggle('hero-slide--active', slide.dataset.movieId === String(activeId));
  });
}

// ---------- Loading state ----------

/**
 * Clears a grid and fills it with skeleton placeholder cards while a
 * real request is in flight. Uses the .skeleton-card styles defined
 * in style.css back in Phase 2.
 * @param {HTMLElement} gridElement
 * @param {number} count
 */
export function renderLoadingState(gridElement, count = 8) {
  gridElement.innerHTML = '';

  const fragment = document.createDocumentFragment();

  for (let i = 0; i < count; i += 1) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';
    // Static structure only, no dynamic/user data — safe to use innerHTML here.
    card.innerHTML = `
      <div class="skeleton-poster"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line skeleton-line--short"></div>
    `;
    fragment.appendChild(card);
  }

  gridElement.appendChild(fragment);
}

// ---------- Error state ----------

/**
 * Clears a grid and shows an error message in its place, with an
 * optional retry button. Reuses the .state-message--error styles
 * defined in style.css back in Phase 2.
 * @param {HTMLElement} gridElement
 * @param {string} message
 * @param {() => void} [onRetry]
 */
export function renderErrorState(gridElement, message, onRetry) {
  gridElement.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'state-message state-message--error';

  const icon = document.createElement('span');
  icon.className = 'state-message__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '⚠️';

  const title = document.createElement('p');
  title.className = 'state-message__title';
  title.textContent = 'Something went wrong';

  const text = document.createElement('p');
  text.className = 'state-message__text';
  text.textContent = message;

  wrapper.append(icon, title, text);

  if (typeof onRetry === 'function') {
    const retryButton = document.createElement('button');
    retryButton.type = 'button';
    retryButton.className = 'btn btn-secondary';
    retryButton.textContent = 'Try again';
    retryButton.addEventListener('click', onRetry);
    wrapper.appendChild(retryButton);
  }

  gridElement.appendChild(wrapper);
}

// ---------- Modal ----------

let modalOverlay = null;
let lastFocusedElement = null;

function isTrailerOpen() {
  return !!modalOverlay && modalOverlay.querySelector('#trailer-overlay').style.display === 'flex';
}

/**
 * Injects a YouTube iframe for the given video key and shows the
 * trailer overlay. Building the iframe fresh each time (rather than
 * reusing a static one) means there's never an empty/stale player.
 * Exported so app.js can call it right after openModal() succeeds —
 * used by the hero's "Watch Trailer" button, which opens the full
 * details modal and immediately shows the trailer within it (the
 * same overlay a card's modal already uses), rather than building a
 * second, separate trailer player.
 * @param {string} trailerKey
 */
export function openTrailer(trailerKey) {
  if (!modalOverlay || !trailerKey) return;

  const frameContainer = modalOverlay.querySelector('#trailer-frame-container');
  frameContainer.innerHTML = '';

  const iframe = document.createElement('iframe');
  iframe.src = `https://www.youtube.com/embed/${trailerKey}?autoplay=1`;
  iframe.title = 'Movie trailer';
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
  iframe.allowFullscreen = true;
  frameContainer.appendChild(iframe);

  modalOverlay.querySelector('#trailer-overlay').style.display = 'flex';
}

/**
 * Hides the trailer overlay and removes the iframe entirely — not
 * just visually hidden, since a hidden-but-present YouTube iframe
 * would keep playing (and its audio would keep going) in the background.
 */
function closeTrailer() {
  if (!modalOverlay) return;

  modalOverlay.querySelector('#trailer-overlay').style.display = 'none';
  modalOverlay.querySelector('#trailer-frame-container').innerHTML = '';
}

// Escape closes whichever layer is actually on top: the trailer if
// it's open, otherwise the modal itself — so it takes two presses to
// get back to the page when a trailer is playing, matching how the
// visual stacking already works (the trailer visually covers the
// modal's own close button and backdrop while it's open).
function handleEscapeKey(event) {
  if (event.key !== 'Escape') return;

  if (isTrailerOpen()) {
    closeTrailer();
    return;
  }

  closeModal();
}

/**
 * Formats minutes into e.g. '2h 22m'. Returns '' for missing/invalid
 * values so callers can hide the element rather than show a blank one.
 * @param {number|null} minutes
 * @returns {string}
 */
function formatRuntime(minutes) {
  if (!minutes || minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

// Captures whatever had focus right before the modal opened, but only
// once per open/close cycle — showModalLoading() fires first and sets
// this; the later openModal()/showModalError() call must not clobber
// it with the close button, which is what receives focus in between.
function captureFocusOrigin() {
  if (lastFocusedElement === null) {
    lastFocusedElement = document.activeElement;
  }
}

// Shows exactly one of the modal's three states. Uses inline
// style.display rather than the `hidden` attribute — .state-message
// and .modal__header both set `display: flex` in style.css, and
// author CSS always beats the browser's default [hidden] rule, so
// `.hidden = true` was silently doing nothing for those two elements
// (they stayed visible, stacked on top of whatever was showing).
// Inline styles always win, regardless of what any class sets.
function setModalSection(section) {
  modalOverlay.querySelector('#modal-loading').style.display = section === 'loading' ? 'flex' : 'none';
  modalOverlay.querySelector('#modal-error').style.display = section === 'error' ? 'block' : 'none';
  modalOverlay.querySelector('.modal__header').style.display = section === 'content' ? 'flex' : 'none';
  modalOverlay.querySelector('#modal-overview-section').style.display = section === 'content' ? 'block' : 'none';
}

function showOverlay() {
  modalOverlay.style.display = 'flex';
  document.body.classList.add('no-scroll');
  document.addEventListener('keydown', handleEscapeKey);
  modalOverlay.querySelector('.modal__close').focus();
}

/**
 * Builds the modal DOM once and appends it to <body>, hidden.
 * Call this once during app initialization, before openModal() is
 * ever used.
 * @param {() => void} onFavoriteToggle - called when the modal's
 *   favorite button is clicked; app.js decides what that means
 *   (ui.js doesn't touch favorites.js directly).
 */
export function initModal(onFavoriteToggle) {
  modalOverlay = document.createElement('div');
  modalOverlay.className = 'modal-overlay';
  // Inline style (not a class toggle) so we don't have to touch the
  // Phase 2 stylesheet, which already sets .modal-overlay to
  // display: flex unconditionally.
  modalOverlay.style.display = 'none';

  modalOverlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <button type="button" class="modal__close" aria-label="Close movie details">&times;</button>
      <div class="modal__backdrop" id="modal-backdrop"></div>
      <div class="modal__body">
        <div class="modal__loading state-message" id="modal-loading">
          <span class="state-message__icon" aria-hidden="true">🎬</span>
          <p class="state-message__title">Loading movie details…</p>
        </div>
        <div id="modal-error"></div>
        <div class="modal__header">
          <img class="modal__poster" id="modal-poster" src="" alt="">
          <div>
            <h2 class="modal__title" id="modal-title"></h2>
            <div class="modal__meta">
              <span id="modal-rating"></span>
              <span id="modal-runtime" hidden></span>
              <span id="modal-release-date"></span>
            </div>
            <div class="modal__genres" id="modal-genres"></div>
            <div class="modal__actions">
              <button type="button" class="btn btn-secondary favorite-button" id="modal-favorite-button" aria-pressed="false">
                <span aria-hidden="true">♡</span>
                <span class="favorite-button__label">Add to Favorites</span>
              </button>
              <button type="button" class="btn btn-secondary" id="modal-trailer-button">
                <span aria-hidden="true">▶</span> Watch Trailer
              </button>
            </div>
          </div>
        </div>
        <div id="modal-overview-section">
          <h3 class="modal__overview-heading">Overview</h3>
          <p class="modal__overview" id="modal-overview"></p>
        </div>
      </div>
      <div class="trailer-overlay" id="trailer-overlay">
        <button type="button" class="trailer-overlay__close" aria-label="Close trailer">&times;</button>
        <div class="trailer-overlay__frame" id="trailer-frame-container"></div>
      </div>
    </div>
  `;

  document.body.appendChild(modalOverlay);

  modalOverlay.querySelector('.modal__close').addEventListener('click', closeModal);

  if (typeof onFavoriteToggle === 'function') {
    modalOverlay.querySelector('#modal-favorite-button').addEventListener('click', onFavoriteToggle);
  }

  modalOverlay.querySelector('#modal-trailer-button').addEventListener('click', () => {
    openTrailer(modalOverlay.dataset.trailerKey);
  });

  const trailerOverlay = modalOverlay.querySelector('#trailer-overlay');
  modalOverlay.querySelector('.trailer-overlay__close').addEventListener('click', closeTrailer);
  // Click on the dimmed area around the video (not the video itself) closes it.
  trailerOverlay.addEventListener('click', (event) => {
    if (event.target === trailerOverlay) {
      closeTrailer();
    }
  });

  // Click on the dimmed backdrop (not the modal content itself) closes it.
  modalOverlay.addEventListener('click', (event) => {
    if (event.target === modalOverlay) {
      closeModal();
    }
  });
}

/**
 * Opens the modal immediately in a loading state, before movie
 * details have arrived — call this first, right on card click, then
 * follow up with openModal() or showModalError() once the fetch settles.
 */
export function showModalLoading() {
  if (!modalOverlay) return;

  captureFocusOrigin();
  // Clear any backdrop image left over from a previously viewed movie.
  modalOverlay.querySelector('#modal-backdrop').style.backgroundImage = '';

  setModalSection('loading');
  showOverlay();
}

/**
 * Populates the modal with a movie's details and shows it.
 * @param {object} movie
 */
export function openModal(movie) {
  if (!modalOverlay) return;

  captureFocusOrigin();

  modalOverlay.dataset.movieId = movie.id;

  const modalPoster = modalOverlay.querySelector('#modal-poster');
  modalPoster.src = movie.posterUrl;
  modalPoster.alt = `${movie.title} poster`;
  modalPoster.onerror = () => {
    modalPoster.onerror = null;
    modalPoster.src = FALLBACK_POSTER_URL;
  };
  modalOverlay.querySelector('#modal-title').textContent = movie.title;
  modalOverlay.querySelector('#modal-rating').textContent = `★ ${movie.rating.toFixed(1)}`;

  const runtimeEl = modalOverlay.querySelector('#modal-runtime');
  const runtimeText = formatRuntime(movie.runtime);
  runtimeEl.textContent = runtimeText;
  runtimeEl.hidden = !runtimeText; // hide rather than leave an empty gap when unknown

  modalOverlay.querySelector('#modal-release-date').textContent = formatDate(movie.releaseDate);
  modalOverlay.querySelector('#modal-overview').textContent = movie.overview;
  modalOverlay.querySelector('#modal-backdrop').style.backgroundImage =
    `url(${movie.backdropUrl})`;

  const genresContainer = modalOverlay.querySelector('#modal-genres');
  genresContainer.innerHTML = '';
  movie.genres.forEach((genre) => {
    const pill = document.createElement('span');
    pill.className = 'modal__genre-pill';
    pill.textContent = genre;
    genresContainer.appendChild(pill);
  });

  setFavoriteButtonState(modalOverlay.querySelector('#modal-favorite-button'), isFavorite(movie.id));

  // Stored on the overlay (not passed as a closure) so the trailer
  // button's one-time click listener from initModal() always reads
  // whichever movie is currently open.
  modalOverlay.dataset.trailerKey = movie.trailerKey || '';
  modalOverlay.querySelector('#modal-trailer-button').style.display = movie.trailerKey
    ? 'inline-flex'
    : 'none';

  setModalSection('content');
  showOverlay();
}

/**
 * Shows an error message inside the modal — e.g. the TMDB request
 * failed and there was no cached data to fall back to. Reuses the
 * same .state-message--error styling as the grid error state.
 * @param {string} message
 * @param {() => void} [onRetry]
 */
export function showModalError(message, onRetry) {
  if (!modalOverlay) return;

  captureFocusOrigin();

  const errorContainer = modalOverlay.querySelector('#modal-error');
  errorContainer.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'state-message state-message--error';

  const icon = document.createElement('span');
  icon.className = 'state-message__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '⚠️';

  const title = document.createElement('p');
  title.className = 'state-message__title';
  title.textContent = 'Could not load details';

  const text = document.createElement('p');
  text.className = 'state-message__text';
  text.textContent = message;

  wrapper.append(icon, title, text);

  if (typeof onRetry === 'function') {
    const retryButton = document.createElement('button');
    retryButton.type = 'button';
    retryButton.className = 'btn btn-secondary';
    retryButton.textContent = 'Try again';
    retryButton.addEventListener('click', onRetry);
    wrapper.appendChild(retryButton);
  }

  errorContainer.appendChild(wrapper);

  setModalSection('error');
  showOverlay();
}

/**
 * @returns {string|null} the id of the movie currently shown in the
 *   modal, or null if the modal hasn't opened a movie yet.
 */
export function getModalMovieId() {
  return modalOverlay ? modalOverlay.dataset.movieId || null : null;
}

/**
 * Updates just the modal's favorite button — used after a toggle,
 * when the modal is already open and only that one control needs to
 * change (no need to re-run the whole openModal populate step).
 * @param {boolean} isFav
 */
export function updateModalFavoriteState(isFav) {
  if (!modalOverlay) return;
  setFavoriteButtonState(modalOverlay.querySelector('#modal-favorite-button'), isFav);
}

/**
 * Hides the modal and returns focus to whatever triggered it.
 */
export function closeModal() {
  if (!modalOverlay || modalOverlay.style.display === 'none') return;

  closeTrailer(); // no-op if it wasn't open; guarantees no lingering iframe

  modalOverlay.style.display = 'none';
  document.body.classList.remove('no-scroll');
  document.removeEventListener('keydown', handleEscapeKey);

  if (lastFocusedElement) {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
}

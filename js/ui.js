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

import { appendSkeletons, setArtwork, setPoster } from './loading.js';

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

// Search defaults to TMDB's relevance order. Popularity remains an explicit
// choice there and the default when returning to the browse grid.
export function setSearchSort(sort, searching) {
  if (searching) {
    sort.options[0].textContent = 'Best match';
    sort.add(new Option('Most popular', 'popularity.desc'), 1);
  } else {
    sort.options[0].textContent = 'Most popular';
    sort.remove(1);
  }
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
 * @param {HTMLElement} buttonEl
 * @param {'hidden'|'loading'|'idle'|'retry'|'expand'} state
 */
export function setLoadMoreState(buttonEl, state) {
  const container = buttonEl.closest('.load-more-container');
  buttonEl.disabled = state === 'loading';
  buttonEl.setAttribute('aria-busy', String(buttonEl.disabled));

  container.hidden = state === 'hidden';
  if (container.hidden) return;
  const labels = {
    loading: 'Loading…',
    retry: 'Retry loading more',
    idle: 'Load More',
    expand: 'Check more results',
  };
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

// Render even punctuation and markup-like queries as literal text.
export function renderTitle(element, title, query) {
  if (!query) {
    element.textContent = title;
    return;
  }
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = title.split(new RegExp('(' + literal + ')', 'iu'));
  element.replaceChildren();
  parts.forEach((part, i) => {
    if (i % 2 === 0) element.append(part);
    else {
      const mark = document.createElement('mark');
      mark.textContent = part;
      element.appendChild(mark);
    }
  });
}

/**
 * Builds a single populated .movie-card element by cloning the
 * <template> already defined in index.html.
 * @param {object} movie
 * @returns {HTMLElement}
 */
function buildMovieCard(movie, query) {
  const clone = cardTemplate.content.cloneNode(true);
  const card = clone.querySelector('.movie-card');

  // Data + accessibility hooks for click/keyboard handling in app.js
  card.dataset.movieId = movie.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `View details for ${movie.title}`);

  const poster = clone.querySelector('.movie-poster');
  setPoster(poster, movie);

  const rating = clone.querySelector('.movie-rating');
  rating.textContent = movie.rating.toFixed(1);
  rating.setAttribute('aria-label', `Rating: ${movie.rating.toFixed(1)} out of 10`);

  const favoriteButton = clone.querySelector('.favorite-button');
  setFavoriteButtonState(favoriteButton, isFavorite(movie.id));

  const title = clone.querySelector('.movie-title');
  renderTitle(title, movie.title, query);

  const releaseDate = clone.querySelector('.movie-release-date');
  releaseDate.textContent = formatDate(movie.releaseDate);

  return card;
}

/**
 * Clears a grid container and renders one card per movie into it.
 * @param {object[]} movies
 * @param {HTMLElement} gridElement
 */
export function renderMovies(movies, gridElement, query) {
  gridElement.innerHTML = '';
  appendMovies(movies, gridElement, query);
}

/**
 * Adds one card per movie to the END of a grid, without touching
 * whatever's already there. Used by Load More; renderMovies (above)
 * is just this with a clear-first step.
 * @param {object[]} movies
 * @param {HTMLElement} gridElement
 */
export function appendMovies(movies, gridElement, query) {
  const fragment = document.createDocumentFragment();
  movies.forEach((movie) => {
    fragment.appendChild(buildMovieCard(movie, query));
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
 * @param {boolean} filtered
 * @param {boolean} partial
 */
export function renderEmptyState(gridElement, query, filtered, partial) {
  gridElement.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'state-message state-message--empty';

  const icon = document.createElement('span');
  icon.className = 'state-message__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '🎬';

  const title = document.createElement('p');
  title.className = 'state-message__title';
  title.textContent = partial ? 'No matches so far' : 'No movies found';

  const text = document.createElement('p');
  text.className = 'state-message__text';
  if (partial) {
    text.textContent = 'Check more results or adjust your filters.';
  } else if (query && filtered) {
    text.textContent = `Try changing or resetting the filters for "${query}".`;
  } else if (query) {
    text.textContent = `We couldn't find anything matching "${query}". Try a different title.`;
  } else {
    text.textContent = 'Try a different genre, year or rating, or reset the filters.';
  }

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

export function setHeroLoading(hero) {
  hero.setAttribute('aria-busy', 'true');
  hero.querySelector('#hero-retry').hidden = true;
  hero.querySelector('#hero-title').textContent = '';
  hero.querySelector('#hero-overview').textContent = '';
  const slider = hero.querySelector('#hero-slider');
  slider.replaceChildren();
  for (let i = 0; i < MAX_HERO_SLIDES; i++) {
    const slide = document.createElement('div');
    slide.className = 'hero-slide hero-slide--pending';
    slide.setAttribute('aria-hidden', 'true');
    slider.appendChild(slide);
  }
}

export function showHeroError(hero, retry) {
  hero.setAttribute('aria-busy', 'false');
  hero.querySelector('#hero-slider').replaceChildren();
  hero.querySelector('#hero-title').textContent = 'Featured movies unavailable';
  const button = hero.querySelector('#hero-retry');
  button.hidden = false;
  button.onclick = retry;
}

/**
 * Populates the hero with a featured movie and a small slider of a
 * few more candidates. All scoped queries are run inside the given
 * heroSection element (app.js owns the reference, same convention
 * as gridElement in renderMovies) rather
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
  heroSection.setAttribute('aria-busy', 'false');
}

/**
 * Updates the hero's main content to show one movie. Exported so
 * app.js can call it again when a slider slide is clicked, without
 * re-running renderHero's slide-list setup.
 * @param {HTMLElement} heroSection
 * @param {object} movie
 */
export function setFeaturedMovie(heroSection, movie) {
  setArtwork(heroSection.querySelector('.hero-backdrop'), movie.backdropUrl);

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

    const artwork = document.createElement('span');
    artwork.className = 'hero-slide__poster';
    const poster = document.createElement('img');
    poster.loading = 'lazy';
    setPoster(poster, movie, true);
    artwork.appendChild(poster);

    const title = document.createElement('span');
    title.className = 'hero-slide__title';
    title.textContent = movie.title;

    slide.append(artwork, title);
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

let modalOverlay;
let lastFocusedElement;
let onClose;
let trailerTimeout;

export function initModal(onFavoriteToggle, onModalClose, onBack) {
  onClose = onModalClose;
  modalOverlay = document.createElement('div');
  modalOverlay.className = 'modal-overlay';
  modalOverlay.hidden = true;
  modalOverlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal__navigation">
        <button type="button" class="modal__back" aria-label="Back to previous movie" hidden>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
          Back
        </button>
        <button type="button" class="modal__close" aria-label="Close movie details">&times;</button>
      </div>
      <div class="modal__backdrop" id="modal-backdrop">
        <img alt="">
        <div class="loading-track" aria-hidden="true"></div>
      </div>
      <div class="modal__body">
        <div class="modal__loading" id="modal-loading" aria-hidden="true" hidden>
          <div class="modal__header">
            <div class="modal__poster skeleton-poster"></div>
            <div class="modal__placeholder">
              <div class="skeleton-line"></div>
              <div class="skeleton-line skeleton-line--short"></div>
              <div class="skeleton-pill"></div>
            </div>
          </div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line skeleton-line--short"></div>
        </div>
        <div class="modal__header" id="modal-header">
          <div class="modal__poster"><img id="modal-poster" alt=""></div>
          <div class="modal__info">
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
              <span class="skeleton-pill" id="trailer-placeholder" aria-hidden="true" hidden></span>
              <button type="button" class="btn btn-secondary" id="modal-trailer-button" hidden>
                <span aria-hidden="true">▶</span> Watch Trailer
              </button>
            </div>
          </div>
        </div>
        <div id="modal-error" role="status" hidden></div>
        <div id="modal-overview-section">
          <h3 class="modal__overview-heading">Overview</h3>
          <p class="modal__overview" id="modal-overview"></p>
        </div>
        <section class="recommendations" aria-labelledby="recommendations-title" hidden>
          <div class="recommendations__header">
            <h3 id="recommendations-title" tabindex="-1">You May Also Like</h3>
          </div>
        </section>
      </div>
      <div class="trailer-overlay" id="trailer-overlay" hidden>
        <button type="button" class="trailer-overlay__close" aria-label="Close trailer">&times;</button>
        <div class="trailer-overlay__frame" id="trailer-frame-container" aria-label="Movie trailer"></div>
        <a id="trailer-link" target="_blank" rel="noopener noreferrer" hidden>Open on YouTube</a>
      </div>
    </div>
  `;
  document.body.appendChild(modalOverlay);
  modalOverlay.querySelector('.modal__back').addEventListener('click', onBack);
  modalOverlay.querySelector('.modal__close').addEventListener('click', closeModal);
  modalOverlay.querySelector('#modal-favorite-button').addEventListener('click', onFavoriteToggle);
  modalOverlay.querySelector('#modal-trailer-button').addEventListener('click', () => {
    openTrailer(modalOverlay.dataset.trailerKey);
  });
  const trailer = modalOverlay.querySelector('#trailer-overlay');
  trailer.querySelector('.trailer-overlay__close').addEventListener('click', closeTrailer);
  trailer.addEventListener('click', event => {
    if (event.target === trailer) closeTrailer();
  });
  modalOverlay.addEventListener('click', event => {
    if (event.target === modalOverlay) closeModal();
  });
  const dialog = modalOverlay.querySelector('.modal');
  const back = dialog.querySelector('.modal__back');
  const carousel = initCarousel(dialog.querySelector('.recommendations'), 'recommendations-grid');
  const { grid } = carousel;
  return {
    ...carousel,
    position() {
      return { top: dialog.scrollTop, left: grid.scrollLeft };
    },
    navigate(hasPrevious, restore) {
      back.hidden = !hasPrevious;
      dialog.scrollTop = restore?.top ?? 0;
      grid.scrollTo({ left: restore?.left ?? 0, behavior: 'instant' });
      // Initial focus belongs to the dialog or the autoplaying trailer.
      if (restore || hasPrevious) {
        const selected = restore && grid.querySelector(`[data-movie-id="${restore.selected}"]`);
        const target = selected || (hasPrevious ? back : dialog.querySelector('.modal__close'));
        target.focus({ preventScroll: true });
      }
      carousel.updateControls();
    },
  };
}

export function initPersonalized() {
  const section = document.getElementById('personalized');
  const carousel = initCarousel(section, 'personalized-grid');
  const button = section.querySelector('#why-picks');
  const explanation = section.querySelector('#picks-explanation');
  button.addEventListener('click', () => {
    explanation.hidden = !explanation.hidden;
    button.setAttribute('aria-expanded', String(!explanation.hidden));
  });
  return {
    ...carousel,
    explain(names, hasFavorites, hasViews) {
      const source = hasFavorites && hasViews ? 'favorites and recent views'
        : hasFavorites ? 'favorites' : 'recent views';
      const genres = new Intl.ListFormat('en').format(names);
      explanation.textContent = `We use your ${source} to find movies in genres you enjoy${genres ? ' like ' + genres : ''}. Higher-rated movies get a boost.`;
    },
    hide() {
      carousel.hide();
      explanation.hidden = true;
      explanation.textContent = '';
      button.setAttribute('aria-expanded', 'false');
    },
  };
}

export function initRecentlyViewed(onClear) {
  const section = document.getElementById('recently-viewed');
  const dialog = document.getElementById('clear-recent-dialog');
  section.querySelector('#clear-recent').addEventListener('click', () => {
    dialog.returnValue = '';
    dialog.showModal();
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'clear') onClear();
  });
  const carousel = initCarousel(section, 'recent-grid', addRemoveButton);
  const [prev, next] = section.querySelectorAll('.recommendations__controls button');
  prev.setAttribute('aria-label', 'Previous recently viewed movies');
  next.setAttribute('aria-label', 'Next recently viewed movies');
  carousel.grid.setAttribute('aria-labelledby', 'recent-heading');
  carousel.grid.removeAttribute('aria-label');
  section.querySelector('.recommendations__error').remove();
  return carousel;
}

function addRemoveButton(card, movie) {
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'recent-remove';
  remove.title = 'Remove from Recently Viewed';
  remove.setAttribute('aria-label', `Remove ${movie.title} from Recently Viewed`);
  remove.textContent = '×';
  card.querySelector('.movie-info').appendChild(remove);
}

// All carousels use native scrolling for touch and keyboard navigation.
function initCarousel(section, gridId, decorateCard) {
  const content = document.getElementById('recommendations-template').content.cloneNode(true);
  const grid = content.querySelector('.recommendations__grid');
  const controls = content.querySelector('.recommendations__controls');
  const [prev, next] = controls.querySelectorAll('button');
  const error = content.querySelector('.recommendations__error');
  const retry = error.querySelector('button');
  grid.id = gridId;
  prev.setAttribute('aria-controls', gridId);
  next.setAttribute('aria-controls', gridId);
  section.querySelector('.recommendations__header').appendChild(controls);
  section.appendChild(content);

  function clearGrid() {
    // A saved card can disappear from the homepage while its dialog is open.
    const heading = section.querySelector('h2, h3');
    if (grid.contains(document.activeElement)) heading.focus({ preventScroll: true });
    if (grid.contains(lastFocusedElement)) lastFocusedElement = heading;
    grid.replaceChildren();
  }

  function updateControls() {
    const end = grid.scrollWidth - grid.clientWidth;
    controls.hidden = end <= 1 || grid.getAttribute('aria-busy') === 'true';
    prev.disabled = grid.scrollLeft <= 1;
    next.disabled = grid.scrollLeft >= end - 1;
  }

  prev.onclick = () => grid.scrollBy({ left: -grid.clientWidth });
  next.onclick = () => grid.scrollBy({ left: grid.clientWidth });
  grid.addEventListener('scroll', updateControls);
  new ResizeObserver(updateControls).observe(grid);

  return {
    grid,
    updateControls,
    hide() {
      section.hidden = true;
      clearGrid();
      grid.setAttribute('aria-busy', 'false');
    },
    loading() {
      section.hidden = false;
      if (document.activeElement === retry) {
        section.querySelector('h2, h3').focus({ preventScroll: true });
      }
      controls.hidden = error.hidden = true;
      grid.hidden = false;
      grid.setAttribute('aria-busy', 'true');
      clearGrid();
      appendSkeletons(grid, Number(getComputedStyle(grid).getPropertyValue('--columns')) || 4);
    },
    show(movies) {
      section.hidden = !movies.length;
      error.hidden = true;
      grid.hidden = !movies.length;
      clearGrid();
      for (const movie of movies) {
        const card = buildMovieCard(movie);
        card.querySelector('.movie-release-date').textContent = movie.releaseDate.slice(0, 4);
        decorateCard?.(card, movie);
        grid.appendChild(card);
      }
      grid.setAttribute('aria-busy', 'false');
      updateControls();
    },
    showError(onRetry) {
      clearGrid();
      grid.setAttribute('aria-busy', 'false');
      grid.hidden = controls.hidden = true;
      error.hidden = false;
      retry.onclick = onRetry;
    },
  };
}

function handleEscapeKey(event) {
  if (event.key !== 'Escape') return;
  if (modalOverlay.querySelector('#trailer-overlay').hidden) closeModal();
  else closeTrailer();
}

export function openTrailer(trailerKey) {
  if (!trailerKey) {
    const notice = modalOverlay.querySelector('#modal-error');
    notice.textContent = 'No trailer available for this movie.';
    notice.hidden = false;
    return;
  }

  const trailer = modalOverlay.querySelector('#trailer-overlay');
  const container = trailer.querySelector('#trailer-frame-container');
  const link = trailer.querySelector('#trailer-link');
  link.href = `https://www.youtube.com/watch?v=${encodeURIComponent(trailerKey)}`;
  const iframe = document.createElement('iframe');
  iframe.title = 'Movie trailer';
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
  iframe.allowFullscreen = true;
  container.setAttribute('aria-busy', 'true');
  iframe.onload = () => {
    if (iframe.parentNode !== container) return;
    clearTimeout(trailerTimeout);
    container.setAttribute('aria-busy', 'false');
  };
  iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(trailerKey)}?autoplay=1`;
  container.replaceChildren(iframe);
  trailer.hidden = false;
  trailer.querySelector('.trailer-overlay__close').focus();
  trailerTimeout = setTimeout(() => {
    link.hidden = false;
  }, 10000);
}

function closeTrailer() {
  const trailer = modalOverlay.querySelector('#trailer-overlay');
  if (trailer.hidden) return;
  clearTimeout(trailerTimeout);
  trailer.hidden = true;
  trailer.querySelector('#trailer-link').hidden = true;
  const container = trailer.querySelector('#trailer-frame-container');
  container.replaceChildren(); // Removing the iframe also stops any audio.
  container.setAttribute('aria-busy', 'false');
  modalOverlay.querySelector('#modal-trailer-button').focus({ preventScroll: true });
}

function formatRuntime(minutes) {
  if (!minutes || minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

// Updating a preview must not move focus, restart animations or reset scroll.
function displayDetails(hasMovie, pending) {
  const dialog = modalOverlay.querySelector('.modal');
  dialog.setAttribute('aria-busy', String(pending));
  modalOverlay.querySelector('#modal-loading').hidden = hasMovie || !pending;
  modalOverlay.querySelector('#modal-header').hidden = !hasMovie;
  modalOverlay.querySelector('#modal-overview-section').hidden = !hasMovie;
  modalOverlay.querySelector('#modal-error').hidden = true;
  if (!hasMovie) {
    delete modalOverlay.dataset.movieId;
    delete modalOverlay.dataset.trailerKey;
    modalOverlay.querySelector('#modal-title').textContent = pending ? 'Loading movie details' : 'Movie details unavailable';
    setArtwork(modalOverlay.querySelector('#modal-backdrop img'), null);
  }

  if (modalOverlay.hidden) {
    lastFocusedElement = document.activeElement;
    document.querySelectorAll('body > header, body > main, body > footer').forEach(el => el.inert = true);
    modalOverlay.hidden = false;
    document.body.classList.add('no-scroll');
    document.addEventListener('keydown', handleEscapeKey);
    dialog.scrollTop = 0;
    modalOverlay.querySelector('.modal__close').focus({ preventScroll: true });
  }
}

export function showModalLoading(movie) {
  if (movie) openModal(movie, true);
  else displayDetails(false, true);
}

export function openModal(movie, pending = false) {
  modalOverlay.dataset.movieId = movie.id;
  setPoster(modalOverlay.querySelector('#modal-poster'), movie);
  setArtwork(modalOverlay.querySelector('#modal-backdrop img'), movie.backdropUrl);
  modalOverlay.querySelector('#modal-title').textContent = movie.title;
  modalOverlay.querySelector('#modal-rating').textContent = `★ ${movie.rating.toFixed(1)}`;
  modalOverlay.querySelector('#modal-release-date').textContent = formatDate(movie.releaseDate);
  modalOverlay.querySelector('#modal-overview').textContent = movie.overview;

  const runtime = modalOverlay.querySelector('#modal-runtime');
  runtime.textContent = formatRuntime(movie.runtime);
  runtime.classList.toggle('skeleton-runtime', pending && !runtime.textContent);
  runtime.hidden = !pending && !runtime.textContent;

  const genres = modalOverlay.querySelector('#modal-genres');
  genres.replaceChildren();
  for (const genre of movie.genres) {
    const pill = document.createElement('span');
    pill.className = 'modal__genre-pill';
    pill.textContent = genre;
    genres.appendChild(pill);
  }

  updateModalFavoriteState(isFavorite(movie.id));
  modalOverlay.dataset.trailerKey = movie.trailerKey || '';
  modalOverlay.querySelector('#modal-trailer-button').hidden = !movie.trailerKey;
  modalOverlay.querySelector('#trailer-placeholder').hidden = !pending || Boolean(movie.trailerKey);
  displayDetails(true, pending);
}

export function showModalError(movie, message, retry) {
  if (movie) openModal(movie);
  else displayDetails(false, false);
  const notice = modalOverlay.querySelector('#modal-error');
  notice.hidden = false;
  notice.textContent = movie ? 'Could not load all movie details.' : message;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'browse-action';
  button.textContent = 'Try again';
  button.onclick = () => {
    modalOverlay.querySelector('.modal__close').focus();
    retry();
  };
  notice.appendChild(button);
}

export function getModalMovieId() {
  return modalOverlay.dataset.movieId || null;
}

export function updateModalFavoriteState(isFav) {
  setFavoriteButtonState(modalOverlay.querySelector('#modal-favorite-button'), isFav);
}

export function closeModal() {
  if (modalOverlay.hidden) return;
  onClose();
  closeTrailer();
  modalOverlay.hidden = true;
  modalOverlay.querySelector('.modal').setAttribute('aria-busy', 'false');
  delete modalOverlay.dataset.movieId;
  document.body.classList.remove('no-scroll');
  document.removeEventListener('keydown', handleEscapeKey);
  document.querySelectorAll('body > header, body > main, body > footer').forEach(el => el.inert = false);
  lastFocusedElement?.focus({ preventScroll: true });
  lastFocusedElement = null;
}

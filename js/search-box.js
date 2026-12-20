import { getMoviePage } from './api.js';
import { setPoster } from './loading.js';
import { renderTitle } from './ui.js';

const HISTORY_KEY = 'moviehub:recent-searches';
const HISTORY_LIMIT = 6;
const PREVIEW_LIMIT = 5;

function readHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(saved)
      ? saved.filter(term => typeof term === 'string' && term.trim()).slice(0, HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

function movieOption(movie, query) {
  const row = document.createElement('div');
  const poster = document.createElement('img');
  setPoster(poster, movie, true);
  const info = document.createElement('div');
  const title = document.createElement('strong');
  renderTitle(title, movie.title, query);
  const meta = document.createElement('span');
  meta.textContent = [movie.releaseDate.slice(0, 4), ...movie.genres.slice(0, 2)].filter(Boolean).join(' · ');
  info.append(title, meta);
  const rating = document.createElement('span');
  rating.className = 'suggestion-rating';
  rating.textContent = movie.rating ? '★ ' + movie.rating.toFixed(1) : '';
  row.append(poster, info, rating);
  return row;
}

function recentOption(term) {
  const row = document.createElement('div');
  row.innerHTML = `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
  const label = document.createElement('span');
  label.textContent = term;
  row.appendChild(label);
  return row;
}

export function initSearchBox(form, { onSearch, onMovie, onClear }) {
  const input = form.querySelector('#search-input');
  const panel = form.querySelector('#search-panel');
  const list = form.querySelector('#search-options');
  const heading = form.querySelector('#suggestions-heading');
  const status = form.querySelector('#search-status');
  const message = form.querySelector('#search-message');
  const clear = form.querySelector('#clear-search');
  const clearHistory = form.querySelector('#clear-search-history');
  const viewAll = form.querySelector('#view-search-results');
  let history = readHistory();
  let choices = [];
  let active = -1;
  let timer;
  let request;
  let preview;

  function saveHistory(term) {
    history = term
      ? [term, ...history.filter(item => item.toLowerCase() !== term.toLowerCase())].slice(0, HISTORY_LIMIT)
      : [];
    try {
      if (history.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      else localStorage.removeItem(HISTORY_KEY);
    } catch {
      // In private or restricted storage, keep the in-memory list.
    }
  }

  function close() {
    clearTimeout(timer);
    timer = null;
    request?.abort();
    request = null;
    choices = [];
    active = -1;
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    list.setAttribute('aria-busy', 'false');
    list.replaceChildren();
    status.textContent = '';
  }

  // Keep the results reachable above the on-screen keyboard.
  function fitPanel() {
    if (panel.hidden) return;
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    panel.style.maxHeight = Math.max(100, bottom - form.getBoundingClientRect().bottom - 20) + 'px';
  }

  function show(items, query, notice = '', pending = false) {
    choices = items;
    active = -1;
    heading.textContent = query ? 'Movies' : 'Recent searches';
    clearHistory.hidden = Boolean(query);
    viewAll.hidden = !query;
    list.setAttribute('aria-busy', String(pending));
    message.hidden = !notice;
    message.textContent = notice;
    list.replaceChildren();
    items.forEach((item, index) => {
      const option = query ? movieOption(item, query) : recentOption(item);
      option.id = 'search-option-' + index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      list.appendChild(option);
    });
    panel.hidden = false;
    fitPanel();
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
    const label = query ? 'movie suggestion' : 'recent search';
    const plural = query ? 's' : 'es';
    status.textContent = notice || items.length + ' ' + label + (items.length === 1 ? '' : plural);
  }

  function suggest() {
    close();
    const query = input.value.trim();
    clear.hidden = !input.value;
    if (!query) {
      if (history.length) show(history, '');
      return;
    }
    if (query.length < 2) return;

    const display = page => show(page.movies.slice(0, PREVIEW_LIMIT), query,
      page.movies.length ? '' : 'No movies found. Try another title.');
    if (preview?.query === query) return display(preview.page);

    timer = setTimeout(async () => {
      timer = null;
      request = new AbortController();
      const { signal } = request;
      show([], query, 'Searching…', true);
      try {
        const page = await getMoviePage({ query }, 1, signal);
        if (signal.aborted) return;
        preview = { query, page };
        display(page);
      } catch {
        if (!signal.aborted) show([], query, 'Suggestions unavailable. Press Search to try again.');
      }
    }, 300);
  }

  function submit(query) {
    close();
    input.value = query;
    clear.hidden = !query;
    if (query) saveHistory(query);
    onSearch(query, preview?.query === query ? preview.page : undefined);
  }

  function choose(index) {
    const item = choices[index];
    if (typeof item === 'string') return submit(item);
    if (!item) return;
    close();
    input.value = item.title;
    clear.hidden = false;
    saveHistory(item.title);
    onMovie(item);
  }

  function reset() {
    close();
    input.value = '';
    clear.hidden = true;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(input.value.trim());
  });
  input.addEventListener('input', event => {
    if (event.isComposing) return;
    if (!input.value.trim()) onClear();
    suggest();
  });
  input.addEventListener('compositionstart', close);
  input.addEventListener('compositionend', suggest);
  input.addEventListener('focus', () => {
    if (!input.value) suggest();
  });
  input.addEventListener('click', () => {
    if (panel.hidden) suggest();
  });
  form.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && (!panel.hidden || request || timer)) {
      event.preventDefault();
      input.focus();
      close();
      return;
    }
    if (event.target !== input) return;
    if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(active);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (panel.hidden) suggest();
    if (!choices.length) return;
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = active < 0 && direction < 0 ? choices.length - 1
      : (active + direction + choices.length) % choices.length;
    const option = list.children[active];
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const option = event.target.closest('[role="option"]');
    if (option) choose([...list.children].indexOf(option));
  });
  clear.addEventListener('click', () => {
    reset();
    onClear();
    input.focus();
    if (panel.hidden && history.length) suggest();
  });
  clearHistory.addEventListener('click', () => {
    saveHistory('');
    input.focus();
    close();
  });
  function outside(event) {
    if ((!panel.hidden || timer) && !form.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
  window.addEventListener('storage', event => {
    if (event.key !== HISTORY_KEY && event.key !== null) return;
    history = readHistory();
    if (!panel.hidden && !input.value.trim()) suggest();
  });
  window.visualViewport?.addEventListener('resize', fitPanel);
  window.addEventListener('resize', fitPanel);
  return { reset };
}

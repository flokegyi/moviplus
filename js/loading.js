import { FALLBACK_POSTER_URL } from './api.js';

// Keep the same image when cached details are enriched, including an image
// that has already fallen back to the local placeholder.
export function setArtwork(image, url, alt = '', fallback = null) {
  image.alt = alt;
  if (image.dataset.source === url) return;
  image.dataset.source = url || '';
  image.hidden = !url;
  image.classList.toggle('artwork-pending', Boolean(url));
  if (!url) {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    return;
  }

  image.onload = () => image.classList.remove('artwork-pending');
  image.onerror = () => {
    if (fallback && image.src !== fallback) {
      image.src = fallback;
    } else {
      image.classList.remove('artwork-pending');
      image.hidden = true;
    }
  };
  image.src = url;
}

export function setPoster(image, movie, decorative = false) {
  setArtwork(image, movie.posterUrl, decorative ? '' : `${movie.title} poster`, FALLBACK_POSTER_URL);
}

export function appendSkeletons(grid, count) {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';
    card.setAttribute('aria-hidden', 'true');
    card.innerHTML = `
      <div class="skeleton-poster"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line skeleton-line--short"></div>
    `;
    fragment.appendChild(card);
  }
  grid.appendChild(fragment);
}

// Each request owns its delay and cleanup. Abort clears the old state
// synchronously, before the next filter selection starts rendering.
export function startResultsLoading(grid, summary, signal, { append, keepCards }) {
  const track = document.getElementById('results-loading');
  const isList = grid.classList.contains('movie-grid--list');
  grid.setAttribute('aria-busy', 'true');
  if (!append && !keepCards) {
    grid.replaceChildren();
    appendSkeletons(grid, isList ? 3 : 10);
  }

  let progress;
  function report(checked, total) {
    if (signal.aborted || !total) return;
    progress = { checked, total };
    if (track.hidden) return;
    const text = `${checked.toLocaleString()} of ${total.toLocaleString()} checked`;
    summary.textContent = text;
    const percent = Math.min(100, 100 * checked / total);
    track.setAttribute('aria-valuenow', Math.round(percent));
    track.setAttribute('aria-valuetext', text);
    track.style.setProperty('--progress', `${percent}%`);
  }

  const delay = setTimeout(() => {
    if (append) {
      const columns = isList ? 1 : getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      appendSkeletons(grid, columns);
      return;
    }
    grid.classList.toggle('is-updating', keepCards);
    track.hidden = false;
    summary.textContent = keepCards ? 'Updating…' : 'Loading…';
    if (progress) report(progress.checked, progress.total);
  }, 200);

  function finish() {
    clearTimeout(delay);
    signal.removeEventListener('abort', finish);
    grid.querySelectorAll('.skeleton-card').forEach(card => card.remove());
    grid.classList.remove('is-updating');
    grid.setAttribute('aria-busy', 'false');
    if (!append) {
      track.hidden = true;
      track.removeAttribute('aria-valuenow');
      track.removeAttribute('aria-valuetext');
      track.style.removeProperty('--progress');
      summary.textContent = '';
    }
  }

  signal.addEventListener('abort', finish, { once: true });
  return { report, finish };
}

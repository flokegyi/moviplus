import { getMoviePage } from './api.js';

// TMDB searches by title and release year. The remaining controls need the
// combined results, since sorting each API page separately breaks their order.
const PAGES_PER_BATCH = 10;
const MAX_PARALLEL = 3;
const RESULTS_PER_PAGE = 20;
const titles = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

function byReleaseDate(a, b, direction) {
  // Undated films belong at the end in either direction.
  if (!a.releaseDate || !b.releaseDate) return Number(!a.releaseDate) - Number(!b.releaseDate);
  return direction * a.releaseDate.localeCompare(b.releaseDate);
}

const comparators = {
  'popularity.desc': (a, b) => b.popularity - a.popularity,
  'vote_average.desc': (a, b) => b.rating - a.rating,
  'primary_release_date.desc': (a, b) => byReleaseDate(a, b, -1),
  'primary_release_date.asc': (a, b) => byReleaseDate(a, b, 1),
  'title.asc': (a, b) => titles.compare(a.title, b.title),
  'title.desc': (a, b) => titles.compare(b.title, a.title),
};

// Keep only the current title/year in memory. Reusing its pages lets users
// change genre, rating and sort without repeating the same network requests.
export class MovieSearch {
  constructor(query, year, firstPage) {
    this.query = query;
    this.year = year;
    // The autocomplete preview is an unfiltered search for the same title.
    this.pages = firstPage && !year ? [firstPage] : [];
    this.limit = PAGES_PER_BATCH;
  }

  includeMore() {
    this.limit = this.pages.length + PAGES_PER_BATCH;
  }

  async readThrough(limit, signal, onProgress) {
    const report = () => {
      if (!onProgress || !this.pages.length) return;
      const checked = this.pages.reduce((sum, page) => sum + page.movies.length, 0);
      onProgress(checked, this.pages[0].totalResults);
    };
    report();
    while (this.pages.length < limit) {
      const loaded = this.pages.length;
      const end = Math.min(limit, loaded + MAX_PARALLEL, this.pages[0]?.totalPages ?? 1);
      if (end <= loaded) break;
      const batch = await Promise.all(Array.from({ length: end - loaded }, (_, i) =>
        getMoviePage({ query: this.query, year: this.year }, loaded + i + 1, signal)
      ));
      signal.throwIfAborted();
      this.pages.push(...batch);
      report();
    }
  }

  async getPage({ genre, rating, sort }, page, signal, onProgress) {
    // Preserve TMDB relevance and ordinary Load More for simple searches.
    if (!genre && !rating && !sort) {
      await this.readThrough(page, signal);
      return this.pages[page - 1];
    }

    // Broad queries can span hundreds of pages. Expand in explicit batches
    // and tell the UI when only part of the search has been checked.
    await this.readThrough(this.limit, signal, onProgress);
    const first = this.pages[0];
    const unique = new Map();
    let checked = 0;
    for (const { movies } of this.pages) {
      checked += movies.length;
      for (const movie of movies) {
        if (genre && !movie.genreIds.includes(Number(genre))) continue;
        if (rating && movie.rating < Number(rating)) continue;
        if (!unique.has(movie.id)) unique.set(movie.id, movie);
      }
    }
    const matches = [...unique.values()];
    if (sort) matches.sort(comparators[sort]);

    const more = this.pages.length < first.totalPages;
    const start = (page - 1) * RESULTS_PER_PAGE;
    return {
      movies: matches.slice(start, start + RESULTS_PER_PAGE),
      page,
      totalPages: Math.ceil(matches.length / RESULTS_PER_PAGE),
      totalResults: matches.length,
      progress: more || first.truncated ? { checked, total: first.totalResults, more } : null,
    };
  }
}

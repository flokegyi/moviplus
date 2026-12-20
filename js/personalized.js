// A favorite is an explicit preference. A view is weaker, and becomes less
// influential as the user opens other movies. Count each title only once.
export function preferredGenres(favorites, recent, genreMap) {
  const weights = new Map();
  const seen = new Set();
  const byName = new Map([...genreMap].map(([id, name]) => [name, id]));
  function add(movie, weight) {
    if (seen.has(movie.id)) return;
    seen.add(movie.id);
    // Older Recently Viewed previews stored genre names only.
    const ids = movie.genreIds?.filter(id => Number.isSafeInteger(id) && id > 0);
    const genres = ids?.length ? ids : movie.genres.map(name => byName.get(name)).filter(Boolean);
    for (const id of new Set(genres)) {
      weights.set(id, (weights.get(id) || 0) + weight);
    }
  }
  favorites.forEach(movie => add(movie, 3));
  recent.forEach((movie, index) => add(movie, 1 / (1 + index / 5)));
  return new Map([...weights].sort((a, b) => b[1] - a[1]).slice(0, 3));
}

// Favor genre affinity over rating. Matching extra interests earns a smaller
// bonus. Group each candidate under its strongest matching genre.
export function rankPicks(candidates, weights, excludedIds) {
  const strongest = Math.max(...weights.values());
  const groups = new Map();
  const seen = new Set(excludedIds);
  for (const movie of candidates) {
    const id = String(movie.id);
    if (!movie.id || seen.has(id)) continue;
    const matches = [...weights.keys()].filter(genre => movie.genreIds.includes(genre));
    if (!matches.length) continue;
    seen.add(id);
    const [primary, ...others] = matches;
    const extra = others.reduce((sum, genre) => sum + weights.get(genre), 0);
    const affinity = (weights.get(primary) + 0.3 * extra) / strongest;
    if (!groups.has(primary)) groups.set(primary, { items: [], shown: 0 });
    groups.get(primary).items.push({ movie, score: 7 * affinity + 0.3 * movie.rating });
  }

  // Reduce a genre's priority as it fills the row, without disturbing the
  // ranking within it. A smaller interest can surface in the first few cards.
  for (const { items } of groups.values()) {
    items.sort((a, b) => b.score - a.score || b.movie.popularity - a.movie.popularity);
  }
  const picks = [];
  while (picks.length < 20) {
    let best;
    let highest = -Infinity;
    for (const group of groups.values()) {
      const item = group.items[group.shown];
      if (!item) continue;
      const priority = item.score / (1 + group.shown * 0.5);
      if (priority > highest) {
        best = group;
        highest = priority;
      }
    }
    if (!best) break;
    picks.push(best.items[best.shown++].movie);
  }
  return picks;
}

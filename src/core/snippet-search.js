'use strict';

function search(rows, filters = {}) {
  const { language, category, tag, kind, origin, favorite, recent, query, prefer, sort } = filters;
  const keys = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = [];
  for (const row of rows) {
    if ((language && row.language !== language) || (category && row.category !== category) ||
        (tag && !row.tags.includes(tag)) || (kind && row.kind !== kind) ||
        (origin && row.builtin !== (origin === 'builtin')) || (favorite && !row.favorite) ||
        (recent && !row.lastUsed)) continue;
    let score = 0;
    if (keys.length) {
      const name = row.name.toLowerCase(), prefix = row.prefix.toLowerCase();
      const fields = [row.aliases.join(' '), row.tags.join(' '), row.category, row.description].map(s => s.toLowerCase());
      for (const key of keys) {
        if (name === key || prefix === key) continue;
        if (name.startsWith(key) || prefix.startsWith(key)) score++;
        else if (name.includes(key) || prefix.includes(key)) score += 2;
        else {
          const index = fields.findIndex(field => field.includes(key));
          if (index < 0) { score = -1; break; }
          score += 3 + index;
        }
      }
    }
    if (score >= 0) matches.push({ row, score });
  }
  matches.sort(({ row: a, score: x }, { row: b, score: y }) =>
    (sort === 'uses' && b.uses - a.uses) ||
    ((sort === 'recent' || recent) && b.lastUsed.localeCompare(a.lastUsed)) ||
    (sort === 'name' && a.name.localeCompare(b.name, 'zh')) ||
    x - y || (b.language === prefer) - (a.language === prefer) || b.favorite - a.favorite ||
    b.lastUsed.localeCompare(a.lastUsed) || b.uses - a.uses);
  return matches.map(m => m.row);
}

module.exports = { search };

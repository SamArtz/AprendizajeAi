export const DEFAULT_MAX_BYTES = 12_000;

export function fragmentArticle(article, lines, maxBytes = DEFAULT_MAX_BYTES) {
  const heading = `Artículo ${article}. `;
  const budget = maxBytes - Buffer.byteLength(heading + '\n');
  if (budget < 4) throw new Error(`Límite insuficiente para el artículo ${article}.`);

  const fragments = [];
  let current = [];
  let bytes = 0;

  function flush() {
    const body = current.map(({ text }) => text).join('\n').trim();
    if (body) fragments.push({
      text: heading + body + '\n',
      pages: [...new Set(current.filter(({ text }) => text.trim()).map(({ page }) => page))],
    });
    current = [];
    bytes = 0;
  }

  for (const { text, page } of lines) {
    let remaining = text;
    while (Buffer.byteLength(remaining) > budget) {
      if (current.length) flush();
      let end = 0;
      let space = 0;
      let size = 0;
      for (const character of remaining) {
        size += Buffer.byteLength(character);
        if (size > budget) break;
        end += character.length;
        if (/\s/u.test(character)) space = end;
      }
      const boundary = space || end;
      current.push({ text: remaining.slice(0, boundary), page });
      flush();
      remaining = remaining.slice(boundary).trimStart();
    }
    if (!remaining && !current.length) continue;
    const length = Buffer.byteLength(remaining);
    if (current.length && bytes + 1 + length > budget) flush();
    if (!remaining && !current.length) continue;
    bytes += length + (current.length ? 1 : 0);
    current.push({ text: remaining, page });
  }
  flush();
  return fragments;
}

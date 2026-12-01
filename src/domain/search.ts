// Bank merchant strings are untidy: "SWIGGY*BANGALORE", "☕ Third Wave Coffee",
// "UPI/CHAI POINT", Devanagari names. Both the merchant and the query are folded
// the same way before comparing.

export function fold(value: string): string {
  return value
    .normalize('NFKD')
    // Drop accents on Latin letters only. In Indian scripts the marks are
    // vowels, and removing them would change the word.
    .replace(/([A-Za-z])\p{M}+/gu, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    // Emoji leave invisible variation selectors behind.
    .replace(/[‌‍︎️]/g, '')
    .trim();
}

export type SearchKey = { words: string; joined: string };

export function searchKey(merchant: string): SearchKey {
  const words = fold(merchant);
  return { words, joined: words.replace(/ /g, '') };
}

/** Every word of the query appears, or the query appears with spaces ignored. */
export function matcher(query: string): ((key: SearchKey) => boolean) | null {
  const q = fold(query);
  if (!q) return null;
  const words = q.split(' ');
  const joined = words.join('');
  return (key) => words.every((w) => key.words.includes(w)) || key.joined.includes(joined);
}

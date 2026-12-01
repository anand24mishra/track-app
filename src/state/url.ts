/** Accepts "192.168.1.20:4010" or a full http(s) URL. Returns null if unusable. */
export function parseBaseUrl(input: string): string | null {
  let value = input.trim().replace(/\/+$/, '');
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;
  // host, optional port, optional path; no spaces, query or fragment
  return /^https?:\/\/(\[[0-9a-f:]+\]|[a-z0-9._-]+)(:\d{1,5})?(\/[^\s?#]*)?$/i.test(value) ? value : null;
}

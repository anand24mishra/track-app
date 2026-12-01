// Money is an integer number of minor units from the moment it is read until it
// is printed. Nothing here divides into a float, and nothing depends on Intl,
// so Hermes on Android prints the same thing as Node in the tests.

const MINOR_DIGITS: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, BHD: 3, KWD: 3, OMR: 3 };

/** "516.49" -> 51649. Returns null for anything that is not an exact amount. */
export function parseDecimal(text: unknown, digits = 2): number | null {
  if (typeof text !== 'string') return null;
  const m = /^\s*(-)?(\d+)(?:\.(\d+))?\s*$/.exec(text);
  if (!m) return null;
  const fraction = m[3] ?? '';
  // More precision than the currency has would be silently lost.
  if (/[1-9]/.test(fraction.slice(digits))) return null;
  const value = Number(m[2] + fraction.slice(0, digits).padEnd(digits, '0'));
  if (!Number.isSafeInteger(value)) return null;
  return m[1] && value !== 0 ? -value : value;
}

export function minorDigits(currency: string): number {
  return MINOR_DIGITS[currency] ?? 2;
}

function split(minor: number, digits: number): [string, string] {
  const s = String(Math.abs(minor)).padStart(digits + 1, '0');
  return digits ? [s.slice(0, -digits), s.slice(-digits)] : [s, ''];
}

/** Indian grouping: last three digits, then pairs. 1234567 -> "12,34,567". */
export function groupIndian(whole: string): string {
  if (whole.length <= 3) return whole;
  const head = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${whole.slice(-3)}`;
}

const groupWestern = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function formatINR(paise: number): string {
  const [whole, fraction] = split(paise, 2);
  return `${paise < 0 ? '-' : ''}₹${groupIndian(whole)}.${fraction}`;
}

/** Rupees read the Indian way; other currencies keep their code and grouping. */
export function formatMoney(minor: number, currency: string): string {
  if (currency === 'INR') return formatINR(minor);
  const [whole, fraction] = split(minor, minorDigits(currency));
  return `${minor < 0 ? '-' : ''}${currency} ${groupWestern(whole)}${fraction ? `.${fraction}` : ''}`;
}

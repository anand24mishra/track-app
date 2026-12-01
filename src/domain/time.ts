// India has one timezone and no daylight saving, so IST is a fixed offset. The
// device timezone is deliberately never consulted: a transaction made at 00:10
// on 1 April in India belongs to April wherever the phone happens to be.

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** The instant shifted so that its UTC getters read as Indian wall-clock time. */
const ist = (ms: number) => new Date(ms + IST_OFFSET_MS);

export function istMonth(ms: number): string {
  return ist(ms).toISOString().slice(0, 7);
}

/** "2026-03" -> "March 2026" */
export function monthLabel(month: string): string {
  const [year, m] = month.split('-');
  return `${MONTHS[Number(m) - 1]} ${year}`;
}

/** "9 Oct 2026" */
export function istDate(ms: number): string {
  const d = ist(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
}

/** "1:00 pm" */
export function istTime(ms: number): string {
  const d = ist(ms);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

export const istDateTime = (ms: number) => `${istDate(ms)}, ${istTime(ms)} IST`;

/**
 * Reads an API timestamp. A string without a zone would be read in the device's
 * timezone, so it is rejected instead.
 */
export function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    // Seconds today are 10 digits; anything past 1e11 can only be milliseconds.
    return value > 1e11 ? Math.trunc(value) : Math.trunc(value * 1000);
  }
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

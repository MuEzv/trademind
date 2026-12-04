export const NY_TZ = 'America/New_York';

const offsetFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: NY_TZ,
  timeZoneName: 'shortOffset',
});

/** New York UTC offset in minutes (e.g. -300 for EST) at the given instant. */
export function nyOffsetMinutes(utcMs: number): number {
  const part = offsetFmt.formatToParts(new Date(utcMs)).find((p) => p.type === 'timeZoneName');
  const m = part?.value.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return 0;
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -mins : mins;
}

const TZ_ABBR: Record<string, number> = { EST: -300, EDT: -240, ET: NaN };

/**
 * Convert a wall-clock time to epoch ms. If tzAbbr is EST/EDT it is used as-is,
 * otherwise the time is interpreted in America/New_York.
 */
export function wallTimeToUtc(
  y: number, mo: number, d: number, h: number, mi: number, s: number, tzAbbr?: string,
): number {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const fixed = tzAbbr ? TZ_ABBR[tzAbbr.toUpperCase()] : undefined;
  if (fixed !== undefined && !Number.isNaN(fixed)) return asUtc - fixed * 60_000;
  let guess = asUtc + 300 * 60_000;
  guess = asUtc - nyOffsetMinutes(guess) * 60_000;
  return asUtc - nyOffsetMinutes(guess) * 60_000;
}

/** ISO string with the New York offset, e.g. 2026-12-04T15:59:33-05:00 */
export function toNyIso(utcMs: number): string {
  const off = nyOffsetMinutes(utcMs);
  const local = new Date(utcMs + off * 60_000);
  const sign = off < 0 ? '-' : '+';
  const abs = Math.abs(off);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** New York calendar date (YYYY-MM-DD) of an instant. */
export function nyDate(utcMs: number): string {
  return toNyIso(utcMs).slice(0, 10);
}

/** New York wall-clock "HH:MM" of an instant. */
export function nyClock(utcMs: number): string {
  return toNyIso(utcMs).slice(11, 16);
}

/** Minutes since midnight New York time. */
export function nyMinuteOfDay(utcMs: number): number {
  const [h, m] = nyClock(utcMs).split(':').map(Number);
  return h * 60 + m;
}

/** Epoch ms of a New York wall time on a given YYYY-MM-DD. */
export function nyDateTime(date: string, hh: number, mm: number): number {
  const [y, mo, d] = date.split('-').map(Number);
  return wallTimeToUtc(y, mo, d, hh, mm, 0);
}

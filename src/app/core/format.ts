import { Day, Measure } from './model';

const LOCALE = 'en-US';

// Making one of these takes far longer than using it, and a board shows thousands of labels.
const COMPACT = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const DIGITS = [0, 1, 2].map((n) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: n }));
const date = (parts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { ...parts, timeZone: 'UTC' });
const DAY = date({ day: 'numeric', month: 'short' });
const DAY_AND_YEAR = date({ day: 'numeric', month: 'short', year: 'numeric' });
const MONTH = date({ month: 'short', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium' });

/** Money goes in front of the number, other units behind it. */
const CURRENCY = /^[$€£₹¥]$/;

/** Zero degrees is not "nothing", so a change of temperature is given in degrees, not percent. */
const DEGREES = '°C';

export function formatValue(value: number | null | undefined, unit = '', compact = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  if (unit === '%') return `${value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(1)}%`;
  const abs = Math.abs(value);
  const body =
    compact && abs >= 10_000 ? COMPACT.format(abs) : trim(abs, abs >= 100 ? 0 : abs >= 10 ? 1 : 2);
  const sign = value < 0 && body !== '0' ? '−' : '';
  if (!unit || CURRENCY.test(unit)) return `${sign}${unit}${body}`;
  return `${sign}${body}${unit === DEGREES ? '' : ' '}${unit}`;
}

function trim(value: number, digits: number): string {
  return DIGITS[digits].format(value);
}

export function formatPercent(fraction: number): string {
  const p = Math.abs(fraction) * 100;
  return `${trim(p, p < 10 ? 1 : 0)}%`;
}

export interface Change {
  /** Unsigned size, such as "8.2%" or "1.3 points". */
  size: string;
  direction: 'up' | 'down' | 'flat';
  tone: 'good' | 'bad' | 'neutral';
  fraction: number;
}

/** Percent measures change in points; everything else changes in percent. */
export function describeChange(
  now: number | null,
  before: number | null,
  m: Measure,
): Change | null {
  if (now === null || before === null) return null;
  const points = m.unit === '%';
  if (!points && before === 0) return null;
  const diff = now - before;
  if (m.unit === DEGREES) {
    const degrees = trim(Math.abs(diff), 1);
    const way = degrees === '0' ? 'flat' : diff > 0 ? 'up' : 'down';
    // Against 15 degrees, so that the "is this big" checks work near zero as well.
    return { size: `${degrees}${DEGREES}`, direction: way, tone: 'neutral', fraction: diff / 15 };
  }
  const fraction = before === 0 ? 0 : diff / Math.abs(before);
  const size = points ? `${trim(Math.abs(diff) * 100, 1)} points` : formatPercent(fraction);
  const direction = parseFloat(size) === 0 ? 'flat' : diff > 0 ? 'up' : 'down';
  const tone =
    direction === 'flat' || m.better === 'neutral'
      ? 'neutral'
      : direction === m.better
        ? 'good'
        : 'bad';
  return { size, direction, tone, fraction };
}

export function formatDay(day: Day, withYear = false): string {
  return (withYear ? DAY_AND_YEAR : DAY).format(day * 86_400_000);
}

/** Clock time of a second in a live dataset, in the viewer's own time zone. */
export function formatTime(second: number): string {
  return TIME.format(second * 1000);
}

export function formatMonth(day: Day): string {
  return MONTH.format(day * 86_400_000);
}

export const dayToIso = (day: Day): string => new Date(day * 86_400_000).toISOString().slice(0, 10);
export const isoToDay = (iso: string): Day =>
  Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/** Keeps acronyms, and lower-cases an ordinary label so that it reads well mid-sentence. */
export function lower(label: string): string {
  return label
    .split(' ')
    .map((w) => (/^[A-Z][a-z]+$/.test(w) || w === 'A' ? w.toLowerCase() : w))
    .join(' ');
}

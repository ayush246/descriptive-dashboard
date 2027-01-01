import { Dataset, Day, Filter, Measure, Range, Preset } from './model';
import type { Context } from './compute';
import { formatDay, formatMonth, formatTime } from './format';

/** Running totals for one group. */
export interface Tally {
  num: number;
  den: number;
}

export const hasDenominator = (m: Measure): boolean => m.kind === 'avg' || m.kind === 'ratio';

/** Null when there is nothing to divide by, so gaps are never drawn as zero. */
export function valueOf(t: Tally | undefined, m: Measure): number | null {
  if (!t) return hasDenominator(m) ? null : 0;
  if (!hasDenominator(m)) return t.num;
  return t.den === 0 ? null : t.num / t.den;
}

/** Adds one row to a tally. Rows missing either side of a ratio are left out of both. */
function adder(ds: Dataset, m: Measure): (row: number, t: Tally) => void {
  if (m.kind === 'count') return (_, t) => void t.num++;
  const num = ds.numbers[m.field!];
  if (m.kind === 'ratio') {
    const den = ds.numbers[m.per!];
    return (row, t) => {
      if (Number.isNaN(num[row]) || Number.isNaN(den[row])) return;
      t.num += num[row];
      t.den += den[row];
    };
  }
  return (row, t) => {
    if (Number.isNaN(num[row])) return;
    t.num += num[row];
    t.den++;
  };
}

/**
 * Every chart on a board asks for the same few selections, so the latest are kept. They go when the
 * dataset does.
 */
const selections = new WeakMap<Dataset, Map<string, readonly number[]>>();
const KEPT = 8;

export function selectRows(
  ds: Dataset,
  range: Range | null,
  filters: Filter[] = [],
): readonly number[] {
  let known = selections.get(ds);
  if (!known) selections.set(ds, (known = new Map()));
  const key = JSON.stringify([range?.from, range?.to, filters.map((f) => [f.field, f.values])]);
  let rows = known.get(key);
  if (!rows) {
    rows = scan(ds, range, filters);
    if (known.size >= KEPT) known.delete(known.keys().next().value!);
    known.set(key, rows);
  }
  return rows;
}

function scan(ds: Dataset, range: Range | null, filters: Filter[]): number[] {
  const days = ds.dateField ? ds.numbers[ds.dateField] : null;
  const tests = filters
    .filter((f) => ds.categories[f.field])
    .map((f) => {
      const { codes, dict } = ds.categories[f.field];
      return { codes, wanted: new Set(f.values.map((v) => dict.indexOf(v))) };
    });
  const rows: number[] = [];
  for (let i = 0; i < ds.rowCount; i++) {
    if (range && days && !(days[i] >= range.from && days[i] <= range.to)) continue;
    if (tests.every((t) => t.codes[i] >= 0 && t.wanted.has(t.codes[i]))) rows.push(i);
  }
  return rows;
}

export function total(ds: Dataset, rows: readonly number[], m: Measure): Tally {
  const t: Tally = { num: 0, den: 0 };
  const add = adder(ds, m);
  for (const row of rows) add(row, t);
  return t;
}

/** Tallies by category code. Rows with no category are skipped. */
export function groupBy(
  ds: Dataset,
  rows: readonly number[],
  m: Measure,
  field: string,
): Map<number, Tally> {
  const { codes } = ds.categories[field];
  return tally(ds, rows, m, (row) => codes[row]);
}

export function groupByTwo(
  ds: Dataset,
  rows: readonly number[],
  m: Measure,
  a: string,
  b: string,
): Map<number, Tally> {
  const left = ds.categories[a].codes;
  const right = ds.categories[b].codes;
  return tally(ds, rows, m, (row) =>
    left[row] < 0 || right[row] < 0 ? -1 : pair(left[row], right[row]),
  );
}

export const pair = (a: number, b: number): number => a * 1000 + b;

function tally(
  ds: Dataset,
  rows: readonly number[],
  m: Measure,
  key: (row: number) => number,
): Map<number, Tally> {
  const add = adder(ds, m);
  const groups = new Map<number, Tally>();
  for (const row of rows) {
    const k = key(row);
    if (k < 0) continue;
    let t = groups.get(k);
    if (!t) groups.set(k, (t = { num: 0, den: 0 }));
    add(row, t);
  }
  return groups;
}

/** The finest steps worth comparing: days, or a few seconds when live. */
export const fineGrain = (ds: Dataset): Grain => (ds.live ? 'step' : 'day');

export interface Bucket extends Range {
  label: string;
  /** Cut short by the edge of the period, so not comparable with the others. */
  partial: boolean;
}

export type Grain = 'step' | 'day' | 'week' | 'month';

/** Seconds per point on a live chart. Live periods also move on by this much at a time. */
export const liveStep = (span: number): number =>
  span <= 60 ? 2 : span <= 300 ? 5 : span <= 900 ? 15 : 30;

export function grainFor(ds: Dataset, range: Range): Grain {
  if (ds.live) return 'step';
  const span = range.to - range.from + 1;
  return span <= 31 ? 'day' : span <= 400 ? 'week' : 'month';
}

/** Weeks are counted back from the end of the period, so the latest one is always complete. */
export function buckets(ds: Dataset, range: Range, grain = grainFor(ds, range)): Bucket[] {
  const out: Bucket[] = [];
  if (grain === 'step') {
    // On fixed marks (:00, :05, …), so points stay put as the period slides along.
    const step = liveStep(range.to - range.from + 1);
    for (let from = range.from; from <= range.to;) {
      const mark = from - (from % step);
      const to = Math.min(range.to, mark + step - 1);
      out.push({ from, to, label: formatTime(from), partial: to - from < step - 1 });
      from = to + 1;
    }
  } else if (grain === 'day') {
    for (let d = range.from; d <= range.to; d++)
      out.push({ from: d, to: d, label: formatDay(d), partial: false });
  } else if (grain === 'week') {
    for (let to = range.to; to >= range.from; to -= 7) {
      const from = Math.max(range.from, to - 6);
      out.unshift({ from, to, label: formatDay(from), partial: to - from < 6 });
    }
  } else {
    for (let from = range.from; from <= range.to;) {
      const d = new Date(from * 86_400_000);
      const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86_400_000;
      const last = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0) / 86_400_000;
      const to = Math.min(range.to, last);
      out.push({ from, to, label: formatMonth(from), partial: from !== first || to !== last });
      from = to + 1;
    }
  }
  return out;
}

/** One value per bucket, optionally for one category value only. */
export function series(
  ds: Dataset,
  rows: readonly number[],
  m: Measure,
  over: Bucket[],
  split?: string,
): Map<number, Tally[]> {
  const days = ds.numbers[ds.dateField!];
  const codes = split ? ds.categories[split].codes : null;
  const add = adder(ds, m);
  const start = over[0]?.from ?? 0;
  const position: number[] = [];
  over.forEach((b, i) => {
    for (let d = b.from; d <= b.to; d++) position[d - start] = i;
  });
  const out = new Map<number, Tally[]>();
  for (const row of rows) {
    const code = codes ? codes[row] : 0;
    const i = position[days[row] - start];
    if (code < 0 || i === undefined) continue;
    let line = out.get(code);
    if (!line) out.set(code, (line = over.map(() => ({ num: 0, den: 0 }))));
    add(row, line[i]);
  }
  return out;
}

/** The period of the same length just before, or null when the data does not reach back that far. */
export function previousRange(ds: Dataset, range: Range): Range | null {
  const length = range.to - range.from + 1;
  const from: Day = range.from - length;
  return from >= ds.minDay ? { from, to: range.from - 1 } : null;
}

export interface Driver {
  field: string;
  value: string;
  /** Part of the total change that this value explains. All values of a field add up to the change. */
  contribution: number;
  share: number;
  now: number | null;
  before: number | null;
  /** How much of the business this value was to begin with. */
  weight: number;
}

/**
 * Splits a change between the values of a category.
 * For averages and ratios, each value counts for its distance from the old overall level times its
 * weight, which covers both "it got worse" and "there is more of it now".
 */
export function drivers(
  ds: Dataset,
  now: readonly number[],
  before: readonly number[],
  m: Measure,
  field: string,
): Driver[] {
  const a = groupBy(ds, now, m, field);
  const b = groupBy(ds, before, m, field);
  const sum = (g: Map<number, Tally>): Tally =>
    [...g.values()].reduce((t, x) => ({ num: t.num + x.num, den: t.den + x.den }), {
      num: 0,
      den: 0,
    });
  const totalNow = sum(a);
  const totalBefore = sum(b);
  const level = valueOf(totalBefore, m) ?? 0;
  const change = (valueOf(totalNow, m) ?? 0) - level;
  const divided = hasDenominator(m);
  const effect = (t: Tally | undefined, whole: Tally): number => {
    if (!t) return 0;
    if (!divided) return t.num;
    return whole.den ? (t.num - level * t.den) / whole.den : 0;
  };
  const { dict } = ds.categories[field];
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((code): Driver => {
      const contribution = effect(a.get(code), totalNow) - effect(b.get(code), totalBefore);
      const old = b.get(code);
      const weight = divided
        ? (old?.den ?? 0) / (totalBefore.den || 1)
        : (old?.num ?? 0) / (totalBefore.num || 1);
      return {
        field,
        value: dict[code],
        contribution,
        share: change === 0 ? 0 : contribution / change,
        now: valueOf(a.get(code), m),
        before: valueOf(old, m),
        weight,
      };
    })
    .sort((x, y) => Math.abs(y.contribution) - Math.abs(x.contribution));
}

/** Category fields worth splitting by. */
export function dimensions(ds: Dataset): string[] {
  return ds.fields
    .filter((f) => f.type === 'category' && ds.categories[f.name].dict.length > 1)
    .map((f) => f.name);
}

export const fieldLabel = (ds: Dataset, name: string | undefined): string =>
  ds.fields.find((f) => f.name === name)?.label ?? name ?? '';

/** Length of each period: days, or seconds for the live ones. */
export const PRESET_LENGTH: Partial<Record<Preset, number>> = {
  '7d': 7,
  '4w': 28,
  '13w': 91,
  '52w': 364,
  '1m': 60,
  '5m': 300,
  '15m': 900,
};

export function presetRange(ds: Dataset, preset: Preset): Range | null {
  if (!ds.dateField) return null;
  const length = PRESET_LENGTH[preset];
  let to = ds.maxDay;
  if (ds.live) {
    const step = liveStep(length ?? ds.maxDay - ds.minDay + 1);
    to = Math.floor((ds.maxDay + 1) / step) * step - 1;
  }
  return { from: length ? Math.max(ds.minDay, to - length + 1) : ds.minDay, to };
}

export function contextFor(ds: Dataset, measures: Measure[], preset: Preset): Context {
  const range = presetRange(ds, preset);
  return { ds, measures, range, previous: range && previousRange(ds, range), filters: [] };
}

import { Dataset, Filter, Measure, Range, WidgetSpec } from './model';
import { Change, describeChange, formatPercent, formatValue, lower } from './format';
import {
  Bucket,
  Tally,
  buckets,
  dimensions,
  drivers,
  fieldLabel,
  grainFor,
  groupBy,
  groupByTwo,
  hasDenominator,
  pair,
  selectRows,
  series,
  total,
  valueOf,
} from './query';

/** Everything a chart is calculated against. */
export interface Context {
  ds: Dataset;
  measures: Measure[];
  range: Range | null;
  previous: Range | null;
  filters: Filter[];
}

export interface Series {
  name: string;
  /** Fixed colour slot, so a value keeps its colour when others are filtered out. -1 is "Other". */
  slot: number;
  values: (number | null)[];
}

export interface Result {
  form: 'kpi' | 'line' | 'stacked' | 'bar' | 'heatmap' | 'drivers' | 'table' | 'note' | 'empty';
  measure?: Measure;
  caption: string;
  categories: string[];
  /** Real category value behind each label; null for "Other", which cannot be filtered on. */
  keys: (string | null)[];
  series: Series[];
  value: number | null;
  change: Change | null;
  /** A single line also gets the same steps of the period before. */
  before?: (number | null)[];
  /** Whether the change in each row of a ranking is good or bad. */
  tones?: (Change['tone'] | null)[];
  table: { columns: string[]; rows: string[][] };
}

const COLOUR_SLOTS = 8;
const MAX_ROWS = 12;

const blank = (form: Result['form'], caption = ''): Result => ({
  form,
  caption,
  categories: [],
  keys: [],
  series: [],
  value: null,
  change: null,
  table: { columns: [], rows: [] },
});

export function compute(spec: WidgetSpec, ctx: Context): Result {
  if (spec.type === 'note') return blank('note');
  const { ds } = ctx;
  const measure = ctx.measures.find((m) => m.id === spec.measure);
  if (!measure)
    return blank('empty', 'The measure this chart used is gone. Edit the chart to pick another.');
  const dims = dimensions(ds);
  const by = spec.by && dims.includes(spec.by) ? spec.by : dims[0];
  const split = spec.split && dims.includes(spec.split) ? spec.split : undefined;
  const filters = [...ctx.filters, ...(spec.filters ?? [])];
  const rows = selectRows(ds, ctx.range, filters);
  if (!rows.length) return blank('empty', 'No rows match these filters.');
  const before = ctx.previous ? selectRows(ds, ctx.previous, filters) : null;

  if (spec.type === 'kpi') return kpi(ctx, measure, rows, before);
  if (spec.type === 'line' || spec.type === 'stacked') {
    if (!ctx.range)
      return blank('empty', 'This chart needs a date column, and this data has none.');
    // Averages and ratios do not add up, so stacking them would show a meaningless total.
    const stacked = spec.type === 'stacked' && !!split && !hasDenominator(measure);
    return overTime(ctx, measure, rows, ctx.range, split, stacked, before);
  }
  if (!by)
    return blank('empty', 'This chart needs a column with categories, and this data has none.');
  if (spec.type === 'heatmap') {
    const other = split && split !== by ? split : dims.find((d) => d !== by);
    return other
      ? heatmap(ctx, measure, rows, by, other)
      : blank('empty', 'A heatmap needs two columns with categories.');
  }
  if (spec.type === 'drivers') {
    if (!before?.length)
      return blank(
        'empty',
        ds.live
          ? 'This fills in once there is an earlier period of the same length to compare with.'
          : 'There is no earlier period to compare with. Pick a shorter period.',
      );
    return driverChart(ctx, measure, rows, before, by);
  }
  return ranking(ctx, measure, rows, before, by, spec.type === 'table' ? 'table' : 'bar');
}

function kpi(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[] | null,
): Result {
  const value = valueOf(total(ctx.ds, rows, m), m);
  const old = before?.length ? valueOf(total(ctx.ds, before, m), m) : null;
  const trend = ctx.range
    ? (series(ctx.ds, rows, m, buckets(ctx.ds, ctx.range)).get(0) ?? []).map((t) => valueOf(t, m))
    : [];
  return {
    ...blank('kpi', old === null ? '' : `${formatValue(old, m.unit)} in the period before`),
    measure: m,
    value,
    change: describeChange(value, old, m),
    series: [{ name: m.label, slot: 0, values: trend }],
    table: {
      columns: [m.label, 'Period before'],
      rows: [[formatValue(value, m.unit, false), formatValue(old, m.unit, false)]],
    },
  };
}

/** Which category values get their own colour. The choice uses all data, so filters never change it. */
function slots(ctx: Context, m: Measure, field: string): Map<number, number> {
  const { ds } = ctx;
  const { dict } = ds.categories[field];
  if (dict.length <= COLOUR_SLOTS) return new Map(dict.map((_, code) => [code, code]));
  const all = groupBy(ds, selectRows(ds, null), m, field);
  const size = (t: Tally) => (hasDenominator(m) ? t.den : Math.abs(t.num));
  return new Map(
    [...all]
      .sort((a, b) => size(b[1]) - size(a[1]))
      .slice(0, 5)
      .map(([code], i) => [code, i]),
  );
}

function overTime(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  range: Range,
  split: string | undefined,
  stacked: boolean,
  earlier: readonly number[] | null,
): Result {
  const over = buckets(ctx.ds, range);
  const grain = grainFor(ctx.ds, range);
  const raw = series(ctx.ds, rows, m, over, split);
  const value = (t: Tally) => valueOf(t, m);
  let lines: Series[];
  if (split) {
    const slot = slots(ctx, m, split);
    const { dict } = ctx.ds.categories[split];
    const other = over.map(() => ({ num: 0, den: 0 }));
    let folded = false;
    lines = [];
    for (const [code, tallies] of raw) {
      if (slot.has(code)) {
        lines.push({ name: dict[code], slot: slot.get(code)!, values: tallies.map(value) });
      } else {
        folded = true;
        tallies.forEach((t, i) => {
          other[i].num += t.num;
          other[i].den += t.den;
        });
      }
    }
    lines.sort((a, b) => a.slot - b.slot);
    if (folded) lines.push({ name: 'Other', slot: -1, values: other.map(value) });
  } else {
    lines = [{ name: m.label, slot: 0, values: (raw.get(0) ?? []).map(value) }];
  }
  const before = split || !earlier?.length ? undefined : stepsBefore(ctx, m, earlier, over.length);
  const labels = over.map((b) => (b.partial ? `${b.label}*` : b.label));
  const caption = split ? splitCaption(lines, m) : lineCaption(lines[0], over, grain, m);
  return {
    ...blank(
      stacked ? 'stacked' : 'line',
      caption + (over.some((b) => b.partial) ? ` * Part of a ${grain} only.` : ''),
    ),
    measure: m,
    categories: labels,
    series: lines,
    before,
    table: {
      columns: [
        grain === 'step'
          ? 'Time'
          : grain === 'week'
            ? 'Week from'
            : grain === 'day'
              ? 'Day'
              : 'Month',
        ...lines.map((l) => l.name),
        ...(before ? ['Period before'] : []),
      ],
      rows: labels.map((label, i) => [
        label,
        ...lines.map((l) => formatValue(l.values[i], m.unit, false)),
        ...(before ? [formatValue(before[i], m.unit, false)] : []),
      ]),
    },
  };
}

/** Step by step next to the current period. Steps that are cut short are left out: they would look like a dip. */
function stepsBefore(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  length: number,
): (number | null)[] | undefined {
  const over = buckets(ctx.ds, ctx.previous!);
  if (Math.abs(over.length - length) > 1) return undefined;
  const values = (series(ctx.ds, rows, m, over).get(0) ?? []).map((t, i) =>
    over[i].partial ? null : valueOf(t, m),
  );
  if (values.filter((v) => v !== null).length < 2) return undefined;
  return Array.from({ length }, (_, i) => values[i] ?? null);
}

function lineCaption(line: Series, over: Bucket[], grain: string, m: Measure): string {
  const points = line.values
    .map((v, i) => ({ v, b: over[i] }))
    .filter((p): p is { v: number; b: Bucket } => p.v !== null && !p.b.partial);
  if (points.length < 3) return '';
  const top = points.reduce((a, p) => (p.v > a.v ? p : a));
  const last = points[points.length - 1];
  const mean = points.reduce((s, p) => s + p.v, 0) / points.length;
  const peak =
    grain === 'step'
      ? `at ${top.b.label}`
      : grain === 'week'
        ? `in the week of ${top.b.label}`
        : grain === 'day'
          ? `on ${top.b.label}`
          : `in ${top.b.label}`;
  const latest = grain === 'step' ? `${last.b.to - last.b.from + 1}-second step` : grain;
  const gap = mean ? (last.v - mean) / Math.abs(mean) : 0;
  const against =
    Math.abs(gap) < 0.02
      ? 'in line with the average'
      : `${m.unit === '°C' ? describeChange(last.v, mean, m)!.size : formatPercent(gap)} ${gap > 0 ? 'above' : 'below'} the average`;
  if (last === top) return `The latest ${latest} is the highest, ${against}.`;
  return `Highest ${peak} at ${formatValue(top.v, m.unit)}. The latest ${latest} is ${against}.`;
}

function splitCaption(lines: Series[], m: Measure): string {
  const third = Math.floor((lines[0]?.values.length ?? 0) / 3);
  if (third < 1) return '';
  const mean = (values: (number | null)[]) => {
    const known = values.filter((v): v is number => v !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  };
  let best: { name: string; change: Change } | null = null;
  for (const line of lines) {
    const change = describeChange(
      mean(line.values.slice(-third)),
      mean(line.values.slice(0, third)),
      m,
    );
    if (
      change &&
      change.direction !== 'flat' &&
      Math.abs(change.fraction) > Math.abs(best?.change.fraction ?? 0)
    ) {
      best = { name: line.name, change };
    }
  }
  if (!best) return 'No part moved much over this period.';
  return `${best.name} moved most: ${best.change.direction} ${best.change.size} from the first third of the period to the last.`;
}

function ranking(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[] | null,
  by: string,
  form: 'bar' | 'table',
): Result {
  const { dict } = ctx.ds.categories[by];
  const old = before?.length ? groupBy(ctx.ds, before, m, by) : null;
  const all = [...groupBy(ctx.ds, rows, m, by)]
    .map(([code, t]) => ({
      name: dict[code],
      key: dict[code] as string | null,
      t,
      was: old?.get(code),
    }))
    .filter((r) => valueOf(r.t, m) !== null)
    .sort((a, b) => valueOf(b.t, m)! - valueOf(a.t, m)!);
  const sum = all.reduce((s, r) => s + r.t.num, 0);
  let shown = all;
  if (form === 'bar' && all.length > MAX_ROWS) {
    const rest = all.slice(MAX_ROWS - 1);
    const add = (list: (Tally | undefined)[]): Tally =>
      list.reduce<Tally>((s, t) => ({ num: s.num + (t?.num ?? 0), den: s.den + (t?.den ?? 0) }), {
        num: 0,
        den: 0,
      });
    shown = [
      ...all.slice(0, MAX_ROWS - 1),
      {
        name: `Other (${rest.length})`,
        key: null,
        t: add(rest.map((r) => r.t)),
        was: add(rest.map((r) => r.was)),
      },
    ];
  }
  const label = lower(m.label);
  let caption = '';
  if (all.length > 1) {
    const first = all[0];
    const last = all[all.length - 1];
    caption =
      valueOf(first.t, m) === valueOf(last.t, m)
        ? `All ${all.length} are equal, at ${formatValue(valueOf(first.t, m), m.unit)}.`
        : !hasDenominator(m) && sum > 0 && last.t.num >= 0
          ? `${first.name} makes up ${formatPercent(first.t.num / sum)} of ${label}, ${last.name} ${formatPercent(last.t.num / sum)}.`
          : `${first.name} is highest at ${formatValue(valueOf(first.t, m), m.unit)}, ${last.name} lowest at ${formatValue(valueOf(last.t, m), m.unit)}.`;
  }
  return {
    ...blank(form, caption),
    measure: m,
    categories: shown.map((r) => r.name),
    tones: old
      ? shown.map((r) => describeChange(valueOf(r.t, m), valueOf(r.was, m), m)?.tone ?? null)
      : undefined,
    keys: shown.map((r) => r.key),
    series: [
      { name: m.label, slot: 0, values: shown.map((r) => valueOf(r.t, m)) },
      ...(old
        ? [{ name: 'Period before', slot: -1, values: shown.map((r) => valueOf(r.was, m)) }]
        : []),
    ],
    table: {
      columns: [fieldLabel(ctx.ds, by), m.label, ...(old ? ['Period before', 'Change'] : [])],
      rows: shown.map((r) => {
        const now = valueOf(r.t, m);
        const was = valueOf(r.was, m);
        const change = describeChange(now, was, m);
        const sign = change?.direction === 'up' ? '+' : change?.direction === 'down' ? '−' : '';
        return [
          r.name,
          formatValue(now, m.unit, false),
          ...(old ? [formatValue(was, m.unit, false), change ? sign + change.size : '–'] : []),
        ];
      }),
    },
  };
}

function heatmap(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  by: string,
  split: string,
): Result {
  const top = (field: string) =>
    [...groupBy(ctx.ds, rows, m, field)]
      .sort((a, b) => (valueOf(b[1], m) ?? 0) - (valueOf(a[1], m) ?? 0))
      .slice(0, MAX_ROWS)
      .map(([code]) => code);
  const down = top(by);
  const across = top(split);
  const cells = groupByTwo(ctx.ds, rows, m, by, split);
  const names = ctx.ds.categories[by].dict;
  const columns = ctx.ds.categories[split].dict;
  const lines = down.map((r) => ({
    name: names[r],
    slot: 0,
    values: across.map((c) => (cells.has(pair(r, c)) ? valueOf(cells.get(pair(r, c)), m) : null)),
  }));
  let high = { text: '', v: -Infinity };
  let low = { text: '', v: Infinity };
  lines.forEach((l) =>
    l.values.forEach((v, i) => {
      if (v === null) return;
      const text = `${l.name}, ${columns[across[i]]}`;
      if (v > high.v) high = { text, v };
      if (v < low.v) low = { text, v };
    }),
  );
  return {
    ...blank(
      'heatmap',
      `Highest: ${high.text} (${formatValue(high.v, m.unit)}). Lowest: ${low.text} (${formatValue(low.v, m.unit)}).`,
    ),
    measure: m,
    categories: across.map((c) => columns[c]),
    series: lines,
    table: {
      columns: [fieldLabel(ctx.ds, by), ...across.map((c) => columns[c])],
      rows: lines.map((l) => [l.name, ...l.values.map((v) => formatValue(v, m.unit, false))]),
    },
  };
}

function driverChart(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[],
  by: string,
): Result {
  const list = drivers(ctx.ds, rows, before, m, by).slice(0, MAX_ROWS);
  const now = valueOf(total(ctx.ds, rows, m), m);
  const was = valueOf(total(ctx.ds, before, m), m);
  const change = describeChange(now, was, m);
  const top = list.find((d) => d.share > 0);
  let caption = `${m.label} barely changed.`;
  if (change && change.direction !== 'flat') {
    caption = `${m.label} went ${change.direction} ${change.size}.`;
    if (top) {
      caption +=
        top.share > 1
          ? ` ${top.value} alone moved it by more than that; the rest pulled the other way.`
          : ` ${top.value} explains ${formatPercent(top.share)} of it.`;
    }
  }
  const signed = (v: number) => `${v > 0 ? '+' : ''}${formatValue(v, m.unit, false)}`;
  return {
    ...blank('drivers', caption),
    measure: m,
    categories: list.map((d) => d.value),
    keys: list.map((d) => d.value),
    series: [{ name: 'Effect on the change', slot: 0, values: list.map((d) => d.contribution) }],
    table: {
      columns: [fieldLabel(ctx.ds, by), 'Effect on the change', 'Now', 'Period before'],
      rows: list.map((d) => [
        d.value,
        signed(d.contribution),
        formatValue(d.now, m.unit, false),
        formatValue(d.before, m.unit, false),
      ]),
    },
  };
}

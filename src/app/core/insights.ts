import { Insight, Measure, Range } from './model';
import { Context } from './compute';
import { describeChange, formatDay, formatPercent, formatTime, formatValue, lower } from './format';
import {
  Driver,
  buckets,
  dimensions,
  drivers,
  fieldLabel,
  fineGrain,
  groupBy,
  hasDenominator,
  selectRows,
  series,
  total,
  valueOf,
} from './query';

const MAX_INSIGHTS = 9;

/** "Look into Other" is no help, so leftovers are never named as the cause. */
const LEFTOVERS = /^(other|elsewhere|unspecified)\b/i;

/**
 * Looks for changes, hidden declines, outliers, unusual days, concentration and data gaps.
 * Each finding has to pass a noise check, so a quiet period gives a short list.
 */
export function findInsights(ctx: Context): Insight[] {
  const visible = ctx.measures.filter((m) => !m.hidden);
  const measures = visible.filter((m) => m.kind !== 'count').slice(0, 8);
  if (!measures.length) measures.push(...visible.slice(0, 1));
  const rows = selectRows(ctx.ds, ctx.range, ctx.filters);
  if (!rows.length) return [];
  // The first seconds of a stream say little about it.
  if (ctx.ds.live && ctx.range && ctx.range.to - ctx.range.from < 29) return [];
  const before = ctx.previous ? selectRows(ctx.ds, ctx.previous, ctx.filters) : [];

  const found: Insight[] = [];
  const told = new Map<string, Insight>();
  const oddDays = new Set<number>();
  measures.forEach((m, rank) => {
    const importance = 1 - rank * 0.06;
    if (before.length) {
      const change = changeInsight(ctx, m, rows, before, importance);
      if (change) {
        // Revenue and orders falling for the same reason is one finding, not two.
        const same = change.cause ? told.get(change.cause) : undefined;
        if (same) {
          same.detail += ` ${m.label} moved the same way.`;
        } else {
          found.push(change.insight);
          if (change.cause) told.set(change.cause, change.insight);
        }
      }
      if (change?.insight.tone !== 'bad') {
        const hidden = hiddenDecline(ctx, m, rows, before, importance);
        if (hidden && !told.has(hidden.cause)) {
          found.push(hidden.insight);
          told.set(hidden.cause, hidden.insight);
        }
      }
    }
    const outlier = outlierInsight(ctx, m, rows, importance);
    if (outlier) found.push(outlier);
    const odd = oddDay(ctx, m, rows, importance);
    if (odd && !oddDays.has(odd.day)) {
      oddDays.add(odd.day);
      found.push(odd.insight);
    }
  });
  const main = measures.find((m) => !hasDenominator(m));
  const heavy = main && concentration(ctx, main, rows);
  if (heavy) found.push(heavy);
  found.push(...gaps(ctx));
  return found.sort((a, b) => b.score - a.score).slice(0, MAX_INSIGHTS);
}

/** Values per day, for judging whether a difference is bigger than the usual ups and downs. */
function daily(ctx: Context, rows: readonly number[], m: Measure, range: Range): number[] {
  return (series(ctx.ds, rows, m, buckets(ctx.ds, range, fineGrain(ctx.ds))).get(0) ?? [])
    .map((t) => valueOf(t, m))
    .filter((v): v is number => v !== null);
}

/** Welch's t for two sets of daily values. */
function separation(a: number[], b: number[]): number {
  if (a.length < 5 || b.length < 5) return 0;
  const stats = [a, b].map((x) => {
    const mean = x.reduce((s, v) => s + v, 0) / x.length;
    return { mean, error: x.reduce((s, v) => s + (v - mean) ** 2, 0) / (x.length - 1) / x.length };
  });
  const spread = Math.sqrt(stats[0].error + stats[1].error);
  return spread === 0 ? 0 : (stats[0].mean - stats[1].mean) / spread;
}

function changeInsight(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[],
  importance: number,
) {
  const now = valueOf(total(ctx.ds, rows, m), m);
  const was = valueOf(total(ctx.ds, before, m), m);
  const change = describeChange(now, was, m);
  if (!change || change.direction === 'flat' || Math.abs(change.fraction) < 0.02) return null;
  const t = separation(daily(ctx, rows, m, ctx.range!), daily(ctx, before, m, ctx.previous!));
  if (Math.abs(t) < 2.5) return null;

  const driver = mainDriver(ctx, m, rows, before);
  const tone = change.tone === 'neutral' ? 'info' : change.tone;
  const noun = change.direction === 'up' ? 'rise' : 'drop';
  const label = lower(m.label);
  let detail = `From ${formatValue(was, m.unit)} to ${formatValue(now, m.unit)}, compared with the period before.`;
  let action =
    tone === 'bad'
      ? `Look for a cause behind the ${noun} in ${label}`
      : `Find out what lifted ${label}`;
  let why = `The ${noun} is spread out, so look for something that affected everything at once.`;
  const inner = driver && innerDriver(ctx, m, rows, before, driver);
  if (driver) {
    const where = placeName(driver, inner);
    detail +=
      driver.share > 1
        ? ` ${driver.value} moved it by more than the whole ${noun}; the rest went the other way.`
        : ` ${driver.value} explains ${formatPercent(driver.share)} of the ${noun}.`;
    if (inner) detail += ` Within ${driver.value}, it is mostly ${inner.value}.`;
    if (tone === 'bad') {
      action = `Find out what changed in ${where}`;
      why = `Getting ${driver.value} back to its earlier level would ${change.direction === 'down' ? 'add' : 'take off'} about ${amount(driver.contribution, m)}.`;
    } else {
      action = tone === 'good' ? `Learn what worked in ${where}` : `Check what changed in ${where}`;
      why = `It had the most effect on ${label}.${tone === 'good' ? ' See if the same can be done elsewhere.' : ''}`;
    }
  }
  const insight: Insight = {
    id: `change:${m.id}`,
    kind: 'change',
    tone,
    score:
      importance * ((tone === 'bad' ? 60 : 38) + Math.min(35, Math.abs(change.fraction) * 100)),
    title: `${m.label} ${change.direction} ${change.size}`,
    detail,
    action,
    why,
    evidence: driver
      ? { type: 'drivers', title: `What moved ${label}`, measure: m.id, by: driver.field }
      : { type: 'line', title: `${m.label} over time`, measure: m.id },
  };
  if (driver) insight.focus = [{ field: driver.field, values: [driver.value] }];
  return { insight, cause: driver ? `${driver.field}:${driver.value}:${change.direction}` : '' };
}

function amount(contribution: number, m: Measure): string {
  return m.unit === '%'
    ? `${formatValue(Math.abs(contribution), '%').slice(0, -1)} points`
    : formatValue(Math.abs(contribution), m.unit);
}

/** The value that explains much more of the change than its size alone would. */
function mainDriver(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[],
): Driver | null {
  let best: { d: Driver; score: number } | null = null;
  for (const field of openDimensions(ctx)) {
    if (byDefinition(ctx, m, field, rows)) continue;
    for (const d of drivers(ctx.ds, rows, before, m, field)) {
      if (LEFTOVERS.test(d.value)) continue;
      const score = Math.min(d.share, 1.5) - d.weight;
      if (d.share >= 0.3 && score > 0.12 && score > (best?.score ?? 0)) best = { d, score };
    }
  }
  return best?.d ?? null;
}

/** Looks one level deeper: which part of "North" changed? */
function innerDriver(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[],
  outer: Driver,
): Driver | null {
  const { codes, dict } = ctx.ds.categories[outer.field];
  const code = dict.indexOf(outer.value);
  const inside = (list: readonly number[]) => list.filter((r) => codes[r] === code);
  const filters = [...ctx.filters, { field: outer.field, values: [outer.value] }];
  const found = mainDriver({ ...ctx, filters }, m, inside(rows), inside(before));
  return found && found.share >= 0.5 ? found : null;
}

const placeName = (outer: Driver, inner: Driver | null): string =>
  inner ? `${outer.value}, ${inner.value}` : outer.value;

/**
 * True when the field was made from the measure itself, so "big trades explain the rise in value", or
 * when it is what the percentage counts, as with the share of buying split into buying and
 * selling: always 100% and 0%, so there is nothing to find.
 */
function byDefinition(ctx: Context, m: Measure, field: string, rows: readonly number[]): boolean {
  const made = ctx.ds.fields.find((f) => f.name === field)?.bandOf ?? [];
  if (m.field && made.includes(m.field)) return true;
  if (m.unit !== '%') return false;
  const levels = [...groupBy(ctx.ds, rows, m, field).values()].map((t) => valueOf(t, m));
  return levels.length > 1 && levels.every((v) => v === null || v === 0 || v === 1);
}

/** Fields not already narrowed to one value by a filter. */
function openDimensions(ctx: Context): string[] {
  const fixed = new Set(ctx.filters.filter((f) => f.values.length === 1).map((f) => f.field));
  return dimensions(ctx.ds).filter((d) => !fixed.has(d));
}

/** A part that is getting worse while the overall number looks fine. */
function hiddenDecline(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  before: readonly number[],
  importance: number,
) {
  if (m.better === 'neutral') return null;
  const whole = Math.abs(valueOf(total(ctx.ds, before, m), m) ?? 0);
  let worst: Driver | null = null;
  for (const field of openDimensions(ctx)) {
    if (byDefinition(ctx, m, field, rows)) continue;
    for (const d of drivers(ctx.ds, rows, before, m, field)) {
      if (LEFTOVERS.test(d.value)) continue;
      const change = describeChange(d.now, d.before, m);
      if (change?.tone !== 'bad' || Math.abs(change.fraction) < 0.08) continue;
      if (Math.abs(d.contribution) < whole * 0.01) continue;
      if (!worst || Math.abs(d.contribution) > Math.abs(worst.contribution)) worst = d;
    }
  }
  if (!worst) return null;
  const only = [{ field: worst.field, values: [worst.value] }];
  const mine = (list: readonly number[], range: Range) => {
    const { codes, dict } = ctx.ds.categories[worst!.field];
    const code = dict.indexOf(worst!.value);
    return daily(
      ctx,
      list.filter((r) => codes[r] === code),
      m,
      range,
    );
  };
  if (Math.abs(separation(mine(rows, ctx.range!), mine(before, ctx.previous!))) < 2.5) return null;
  const change = describeChange(worst.now, worst.before, m)!;
  const label = lower(m.label);
  const inner = innerDriver(ctx, m, rows, before, worst);
  const overall = describeChange(
    valueOf(total(ctx.ds, rows, m), m),
    valueOf(total(ctx.ds, before, m), m),
    m,
  );
  let detail = `From ${formatValue(worst.before, m.unit)} to ${formatValue(worst.now, m.unit)}.`;
  if (inner) detail += ` It is mostly ${inner.value}.`;
  if (overall) {
    detail +=
      overall.direction === 'flat'
        ? ` Overall ${label} looks unchanged, which hides it.`
        : ` Overall ${label} went ${overall.direction} ${overall.size}${overall.tone === 'bad' ? '' : ', which hides it'}.`;
  }
  const insight: Insight = {
    id: `hidden:${m.id}:${worst.field}:${worst.value}`,
    kind: 'hidden',
    tone: 'bad',
    score: importance * (55 + Math.min(30, Math.abs(change.fraction) * 60)),
    title: `${worst.value}: ${label} ${change.direction} ${change.size}`,
    detail,
    action: `Look into ${label} for ${placeName(worst, inner)}`,
    why: `Undoing this would ${change.direction === 'down' ? 'add' : 'take off'} about ${amount(worst.contribution, m)} overall.`,
    evidence: inner
      ? {
          type: 'line',
          title: `${m.label}: ${worst.value}`,
          measure: m.id,
          split: inner.field,
          filters: only,
        }
      : { type: 'line', title: `${m.label}: ${worst.value}`, measure: m.id, filters: only },
    focus: only,
  };
  return { insight, cause: `${worst.field}:${worst.value}:${change.direction}` };
}

/** One part whose average or ratio is clearly worse than the rest. */
function outlierInsight(
  ctx: Context,
  m: Measure,
  rows: readonly number[],
  importance: number,
): Insight | null {
  // Prices and order values differ by nature between products, so a low one is not a finding.
  const price = m.unit !== '' && m.unit !== '%' && m.better === 'up';
  if (!hasDenominator(m) || m.better === 'neutral' || price) return null;
  const all = total(ctx.ds, rows, m);
  // A ratio can divide by thousands of bytes and still rest on three payments, so count rows too.
  const enough = ctx.ds.live ? 30 : 12;
  let worst: {
    field: string;
    name: string;
    value: number;
    rest: number;
    gap: number;
    den: number;
    score: number;
  } | null = null;
  for (const field of openDimensions(ctx)) {
    if (byDefinition(ctx, m, field, rows)) continue;
    const { codes, dict } = ctx.ds.categories[field];
    const size = new Map<number, number>();
    for (const row of rows) size.set(codes[row], (size.get(codes[row]) ?? 0) + 1);
    for (const [code, t] of groupBy(ctx.ds, rows, m, field)) {
      if (LEFTOVERS.test(dict[code])) continue;
      const count = size.get(code) ?? 0;
      if (count < enough || rows.length - count < enough) continue;
      const share = t.den / all.den;
      const value = valueOf(t, m);
      const rest = valueOf({ num: all.num - t.num, den: all.den - t.den }, m);
      if (value === null || !rest || share < 0.03 || t.den < 30) continue;
      const gap = (value - rest) / Math.abs(rest);
      if ((m.better === 'down') !== gap > 0 || Math.abs(gap) < 0.25) continue;
      const score = Math.abs(gap) * Math.sqrt(share);
      if (!worst || score > worst.score)
        worst = { field, name: dict[code], value, rest, gap, den: t.den, score };
    }
  }
  if (!worst) return null;
  const label = lower(m.label);
  const excess = Math.abs(worst.value - worst.rest) * worst.den;
  const top = m.kind === 'ratio' && m.better === 'down' ? lower(fieldLabel(ctx.ds, m.field)) : '';
  return {
    id: `outlier:${m.id}`,
    kind: 'outlier',
    tone: 'bad',
    score: importance * (32 + Math.min(26, worst.score * 40)),
    title: `${worst.name}: ${label} is well ${m.better === 'down' ? 'above' : 'below'} the rest`,
    detail: `${formatValue(worst.value, m.unit)}, against ${formatValue(worst.rest, m.unit)} for the rest.`,
    action: `Compare how ${worst.name} differs from the rest`,
    why: top
      ? `At the level of the rest there would have been about ${formatValue(Math.round(excess))} fewer ${top} in this period.`
      : `Closing the gap would improve the overall ${label}.`,
    evidence: {
      type: 'bar',
      title: `${m.label} by ${lower(fieldLabel(ctx.ds, worst.field))}`,
      measure: m.id,
      by: worst.field,
    },
    focus: [{ field: worst.field, values: [worst.name] }],
  };
}

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length ? (s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) : 0;
};

/** The day furthest from what is normal for its weekday. */
function oddDay(ctx: Context, m: Measure, rows: readonly number[], importance: number) {
  if (!ctx.range || ctx.range.to - ctx.range.from < 20) return null;
  const days = buckets(ctx.ds, ctx.range, fineGrain(ctx.ds)).filter((b) => !b.partial);
  const points = (series(ctx.ds, rows, m, days).get(0) ?? [])
    .map((t, i) => ({ day: days[i].from, v: valueOf(t, m) }))
    .filter((p): p is { day: number; v: number } => p.v !== null);
  if (points.length < 21) return null;
  // Days are compared with the same weekday. Seconds have no such rhythm.
  const live = !!ctx.ds.live;
  const cycle = live ? 1 : 7;
  const dayColumn = ctx.ds.numbers[ctx.ds.dateField!];
  const filled = new Set(rows.map((r) => dayColumn[r]));
  const usual = Array.from({ length: cycle }, (_, w) =>
    median(points.filter((p) => p.day % cycle === w).map((p) => p.v)),
  );
  const off = points.map((p) => ({
    ...p,
    usual: usual[p.day % cycle],
    gap: p.v - usual[p.day % cycle],
  }));
  const scale = 1.4826 * median(off.map((p) => Math.abs(p.gap)));
  const worst = off.reduce((a, p) => (Math.abs(p.gap) > Math.abs(a.gap) ? p : a));
  if (
    !scale ||
    !worst.usual ||
    Math.abs(worst.gap) / scale < (live ? 8 : 5) ||
    Math.abs(worst.gap / worst.usual) < 0.35
  )
    return null;
  const direction = worst.gap > 0 ? 'up' : 'down';
  if (!live && !hasDenominator(m) && !filled.has(worst.day)) {
    const day = formatDay(worst.day, ctx.range.to - ctx.range.from > 300);
    const missing = points.filter((p) => !filled.has(p.day)).length;
    const insight: Insight = {
      id: `gap:${worst.day}`,
      kind: 'quality',
      tone: 'info',
      score: 45,
      title: missing > 1 ? `No data for ${missing} days, including ${day}` : `No data for ${day}`,
      detail: 'There are no rows at all, so totals for this period are too low.',
      action: `Check why nothing was recorded on ${day}`,
      why: 'If the source was down, compare averages or shares instead of totals.',
      evidence: { type: 'line', title: `${m.label} over time`, measure: m.id },
    };
    return { insight, day: worst.day };
  }
  const bad = m.better !== 'neutral' && m.better !== direction;
  const label = lower(m.label);
  const date = live
    ? formatTime(worst.day)
    : formatDay(worst.day, ctx.range.to - ctx.range.from > 300);
  const at = live ? 'at' : 'on';
  const normal = live
    ? `${days[0].to - days[0].from + 1} seconds normally bring`
    : 'that weekday normally brings';
  const insight: Insight = {
    id: `anomaly:${m.id}:${worst.day}`,
    kind: 'anomaly',
    tone: bad ? 'bad' : 'info',
    score: importance * ((bad ? 48 : 34) + Math.min(20, (Math.abs(worst.gap) / scale) * 1.2)),
    title: `Unusually ${direction === 'up' ? 'high' : 'low'} ${label} ${at} ${date}`,
    detail: `${formatValue(worst.v, m.unit)}, where ${normal} about ${formatValue(worst.usual, m.unit)}.`,
    action: `Confirm what happened ${at} ${date}`,
    why: bad
      ? `The gap was about ${amount(worst.gap, m)}. If something broke, make sure an alert would catch it next time.`
      : `If it was a one-off, keep it in mind when you compare periods.`,
    evidence: { type: 'line', title: `${m.label} over time`, measure: m.id },
  };
  return { insight, day: worst.day };
}

function concentration(ctx: Context, m: Measure, rows: readonly number[]): Insight | null {
  const label = lower(m.label);
  let best: { field: string; name: string; share: number; count: number } | null = null;
  for (const field of openDimensions(ctx)) {
    if (byDefinition(ctx, m, field, rows)) continue;
    const groups = [...groupBy(ctx.ds, rows, m, field)];
    const sum = groups.reduce((s, [, t]) => s + t.num, 0);
    if (groups.length < 4 || sum <= 0 || groups.some(([, t]) => t.num < 0)) continue;
    const [code, top] = groups.reduce((a, g) => (g[1].num > a[1].num ? g : a));
    if (LEFTOVERS.test(ctx.ds.categories[field].dict[code])) continue;
    const share = top.num / sum;
    if (share >= 0.4 && share > (best?.share ?? 0)) {
      best = { field, name: ctx.ds.categories[field].dict[code], share, count: groups.length };
    }
  }
  if (!best) return null;
  return {
    id: `concentration:${m.id}:${best.field}`,
    kind: 'concentration',
    tone: 'info',
    score: 30 + best.share * 20,
    title: `${best.name} makes up ${formatPercent(best.share)} of ${label}`,
    detail: `That is one of ${best.count} values in ${lower(fieldLabel(ctx.ds, best.field))}.`,
    action:
      m.better === 'neutral'
        ? `Check ${best.name} first when the total moves`
        : `Decide how much to rely on ${best.name}`,
    why: `A 10% dip there would take about ${formatPercent(best.share * 0.1)} off total ${label}.`,
    evidence: {
      type: 'bar',
      title: `${m.label} by ${lower(fieldLabel(ctx.ds, best.field))}`,
      measure: m.id,
      by: best.field,
    },
  };
}

function gaps(ctx: Context): Insight[] {
  return ctx.ds.fields
    .filter((f) => f.type !== 'text' && f.missing / ctx.ds.rowCount > 0.05)
    .sort((a, b) => b.missing - a.missing)
    .slice(0, 2)
    .map((f) => ({
      id: `quality:${f.name}`,
      kind: 'quality' as const,
      tone: 'info' as const,
      score: 25 + (40 * f.missing) / ctx.ds.rowCount,
      title: `${f.label} is empty in ${formatPercent(f.missing / ctx.ds.rowCount)} of rows`,
      detail: `Charts that use ${lower(f.label)} leave out those ${formatValue(f.missing)} rows.`,
      action: `Fill in the missing ${lower(f.label)} values`,
      why: 'Until then, totals split by this column will be too low.',
    }));
}

/** One or two sentences that sum up the period. */
export function headline(ctx: Context, insights: Insight[]): string {
  const m = ctx.measures.find((x) => !x.hidden);
  if (!m) return '';
  const rows = selectRows(ctx.ds, ctx.range, ctx.filters);
  if (!rows.length) return 'No rows match these filters.';
  const now = valueOf(total(ctx.ds, rows, m), m);
  let text = `${m.label} ${hasDenominator(m) ? 'averaged' : 'came to'} ${formatValue(now, m.unit)}`;
  if (ctx.previous) {
    const before = selectRows(ctx.ds, ctx.previous, ctx.filters);
    const change = describeChange(
      now,
      before.length ? valueOf(total(ctx.ds, before, m), m) : null,
      m,
    );
    if (change)
      text +=
        change.direction === 'flat'
          ? ', the same as before'
          : `, ${change.direction} ${change.size}`;
  }
  const worry = insights.find((i) => i.tone === 'bad');
  if (!worry) return ctx.previous ? `${text}. Nothing needs attention.` : `${text}.`;
  return `${text}. Next step: ${worry.action.charAt(0).toLowerCase() + worry.action.slice(1)}.`;
}

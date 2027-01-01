import { Dataset, Filter, Measure, WidgetSpec, WidgetType } from './model';
import { lower } from './format';
import { dimensions, fieldLabel, hasDenominator } from './query';

export interface Answer {
  spec: WidgetSpec;
  /** False when no measure or category was recognised, so the chart is only a starting point. */
  understood: boolean;
}

const SHAPES: [RegExp, WidgetType][] = [
  [/\b(why|drivers?|explains?|caused?|what changed|what moved)\b/, 'drivers'],
  [/\b(heat ?map|matrix|grid)\b/, 'heatmap'],
  [/\b(table|list)\b/, 'table'],
  [/\b(stack(ed)?|mix|make ?up|composition)\b/, 'stacked'],
  [/\b(bars?|rank(ed|ing)?|top|bottom|best|worst|highest|lowest)\b/, 'bar'],
  [
    /\b(line|trend|over time|time ?line|history|daily|weekly|monthly|per (day|week|month))\b/,
    'line',
  ],
  [/\b(total|how (much|many)|number|kpi|overall)\b/, 'kpi'],
];

/** Turns "revenue by region over time" into a chart, by matching words. Nothing leaves the browser. */
export function ask(question: string, ds: Dataset, measures: Measure[]): Answer {
  const text = normalise(question);
  const visible = measures.filter((m) => !m.hidden);
  const measure = bestMatch(text, visible, (m) => [
    m.label,
    m.label.replace(/^Average /, ''),
    m.field && m.kind !== 'ratio' ? m.field : '',
  ]);
  const rest = measure ? remove(text, measure.words) : text;

  const fields = dimensions(ds);
  const mentioned = fields
    .map((f) => ({ f, at: findAny(rest, [fieldLabel(ds, f), f]) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.f);

  const filters: Filter[] = [];
  for (const f of fields) {
    const values = ds.categories[f].dict.filter(
      (v) => v.length > 1 && find(rest, normalise(v)) >= 0,
    );
    if (values.length) filters.push({ field: f, values });
  }

  const wanted = SHAPES.find(([pattern]) => pattern.test(text))?.[1];
  const overTime = SHAPES[5][0].test(text);
  const chosen = measure?.item ?? visible[0] ?? measures[0];
  let [by, split] = mentioned;
  let type: WidgetType =
    wanted ?? (by ? (split ? 'heatmap' : 'bar') : filters.length ? 'line' : 'kpi');
  if ((type === 'bar' || type === 'table') && overTime) type = 'line';
  if (type === 'line' || type === 'stacked') {
    split = by ?? (type === 'stacked' ? fields[0] : undefined);
    by = undefined as never;
    if (type === 'stacked' && hasDenominator(chosen)) type = 'line';
  }
  if (!by && (type === 'bar' || type === 'drivers' || type === 'heatmap' || type === 'table')) {
    by = fields.find((f) => !filters.some((x) => x.field === f)) ?? fields[0];
  }
  if (type === 'heatmap' && !split) split = fields.find((f) => f !== by)!;

  const spec: WidgetSpec = { type, measure: chosen?.id ?? '', by, split, filters, title: '' };
  spec.title = titleFor(spec, ds, measures);
  return { spec, understood: !!(measure || mentioned.length || filters.length) };
}

export function titleFor(spec: WidgetSpec, ds: Dataset, measures: Measure[]): string {
  if (spec.type === 'note') return 'Note';
  const label = measures.find((m) => m.id === spec.measure)?.label ?? 'Chart';
  const by = lower(fieldLabel(ds, spec.by));
  const split = lower(fieldLabel(ds, spec.split));
  let title = label;
  if (spec.type === 'drivers') title = `What moved ${lower(label)}, by ${by}`;
  else if (spec.type === 'heatmap') title = `${label} by ${by} and ${split}`;
  else if (spec.type === 'line' || spec.type === 'stacked')
    title = split ? `${label} over time by ${split}` : `${label} over time`;
  else if (spec.type !== 'kpi') title = `${label} by ${by}`;
  const only = (spec.filters ?? []).flatMap((f) => f.values);
  return only.length ? `${title}: ${only.join(', ')}` : title;
}

/** Example questions built from the data that is loaded. */
export function examples(ds: Dataset, measures: Measure[]): string[] {
  const visible = measures.filter((m) => !m.hidden);
  const first = visible[0] && lower(visible[0].label);
  const second = visible[1] && lower(visible[1].label);
  const [a, b] = dimensions(ds).map((d) => lower(fieldLabel(ds, d)));
  const out: string[] = [];
  if (first && a && ds.dateField) out.push(`why did ${first} change by ${a}`);
  if (second && a) out.push(`${second} by ${b ?? a}`);
  if (first && a && ds.dateField) out.push(`${first} over time by ${a}`);
  if (first && a && b) out.push(`heatmap of ${first} by ${a} and ${b}`);
  return out;
}

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[_\-?!.,:;'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Compares words without a plural "s", so "regions" finds "region". */
const stem = (word: string): string =>
  word.length > 3 ? word.replace(/ies$/, 'y').replace(/s$/, '') : word;

function find(text: string, phrase: string): number {
  if (!phrase) return -1;
  const words = text.split(' ').map(stem);
  const target = phrase.split(' ').map(stem);
  for (let i = 0; i + target.length <= words.length; i++) {
    if (target.every((w, j) => words[i + j] === w)) return i;
  }
  return -1;
}

const findAny = (text: string, phrases: string[]): number =>
  phrases.map((p) => find(text, normalise(p))).find((i) => i >= 0) ?? -1;

/** The longest name wins: "return rate" beats "returns". */
function bestMatch<T>(text: string, items: T[], names: (item: T) => (string | undefined)[]) {
  let best: { item: T; words: string } | null = null;
  for (const item of items) {
    for (const name of names(item)) {
      const words = normalise(name ?? '');
      if (words && find(text, words) >= 0 && words.length > (best?.words.length ?? 0))
        best = { item, words };
    }
  }
  return best;
}

function remove(text: string, phrase: string): string {
  const words = text.split(' ');
  words.splice(find(text, phrase), phrase.split(' ').length);
  return words.join(' ');
}

import { CategoryColumn, Dataset, Field, Measure } from './model';
import { lower } from './format';

export type Cell = string | number | boolean | Date | null | undefined;

const MAX_CATEGORIES = 60;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const EMPTY = /^(|-|–|n\/?a|null|none|nan|undefined)$/i;
const ID_NAME = /(^|[\s_-])(id|zip|zipcode|postcode|postal|phone|code|sku|uuid|guid|number|no)$/i;
const LOWER_IS_BETTER =
  /cost|expens|refund|return|churn|complain|defect|delay|error|cancel|ticket|bounce|downtime|incident|late|wait|loss|debt|overdue|days|duration|absen/i;
const AVERAGED =
  /rate|percent|pct|ratio|price|score|rating|age$|average|avg|mean|margin|temperature|speed|duration|days|nps|csat|satisfaction/i;

/** Builds a typed, column-wise dataset from a header row and data rows. */
export function buildDataset(
  name: string,
  header: string[],
  rows: Cell[][],
  usDates = true,
): Dataset {
  const names = uniqueNames(header);
  const body = rows.filter((r) => r.some((c) => !isEmpty(c)));
  const fields: Field[] = [];
  const numbers: Dataset['numbers'] = {};
  const categories: Dataset['categories'] = {};

  names.forEach((column, i) => {
    const cells = body.map((r) => (isEmpty(r[i]) ? null : r[i]!));
    const filled = cells.filter((c) => c !== null);
    const field: Field = {
      name: column,
      label: labelFor(column),
      type: 'text',
      unit: '',
      missing: cells.length - filled.length,
    };
    fields.push(field);
    if (!filled.length) return;

    const isId = ID_NAME.test(column.replace(/([a-z])([A-Z])/g, '$1 $2'));
    const isYear = /year/i.test(column);
    const dates = parseDates(cells, usDates);
    if (dates) {
      field.type = 'date';
      numbers[column] = dates;
      return;
    }
    const parsed = isId || isYear ? null : parseNumbers(cells);
    if (parsed) {
      field.type = 'number';
      field.unit = parsed.unit;
      field.missing = parsed.values.filter(Number.isNaN).length;
      numbers[column] = parsed.values;
      return;
    }
    const category = encode(cells);
    const n = category.dict.length;
    // Mostly-unique columns are names or free text: grouping by them says nothing.
    if (n <= MAX_CATEGORIES && (n <= 12 || n < filled.length / 2)) {
      field.type = 'category';
      categories[column] = category;
    }
  });

  const dateField = fields.find((f) => f.type === 'date')?.name ?? null;
  const [minDay, maxDay] = extent(dateField ? numbers[dateField] : []);
  return {
    id: hash(names.join('|')),
    name,
    rowCount: body.length,
    fields,
    numbers,
    categories,
    dateField,
    minDay,
    maxDay,
  };
}

function isEmpty(c: Cell): boolean {
  return c === null || c === undefined || (typeof c === 'string' && EMPTY.test(c.trim()));
}

function uniqueNames(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((h, i) => {
    const base = String(h ?? '').trim() || `Column ${i + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

function labelFor(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + lower(words.slice(1));
}

function extent(values: number[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return min === Infinity ? [0, 0] : [min, max];
}

/** The same columns give the same id, so a refreshed file keeps its boards and actions. */
function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function encode(cells: (Cell | null)[]): CategoryColumn {
  const counts = new Map<string, number>();
  const text = cells.map((c) => (c === null ? null : String(c).trim()));
  for (const t of text) if (t !== null) counts.set(t, (counts.get(t) ?? 0) + 1);
  const dict = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  const index = new Map(dict.map((v, i) => [v, i]));
  return { dict, codes: text.map((t) => (t === null ? -1 : index.get(t)!)) };
}

function parseNumbers(cells: (Cell | null)[]): { values: number[]; unit: string } | null {
  const text = cells.filter((c): c is string => typeof c === 'string');
  // "1.234,56": commas are decimals when some cell can only be read that way.
  const decimalComma =
    text.some((t) => /\d,\d{1,2}\D*$/.test(t) || /\.\d{3},/.test(t)) &&
    !text.some((t) => /\.\d{1,2}\D*$/.test(t));
  const units = new Map<string, number>();
  let bad = 0;
  let filled = 0;
  const values = cells.map((c) => {
    if (c === null) return NaN;
    filled++;
    if (typeof c === 'number') return c;
    if (typeof c !== 'string') return (bad++, NaN);
    const m =
      /^(\()?\s*([-−+])?\s*([$€£₹¥])?\s*([-−])?\s*(\d[\d.,\s']*|\.\d+)\s*([$€£₹¥%])?\s*(\))?$/.exec(
        c.trim(),
      );
    if (!m) return (bad++, NaN);
    const unit = m[3] ?? m[6] ?? '';
    units.set(unit, (units.get(unit) ?? 0) + 1);
    const digits = m[5].replace(/[\s']/g, '');
    const plain = decimalComma
      ? digits.replace(/\./g, '').replace(',', '.')
      : digits.replace(/,/g, '');
    const value = Number(plain) * (m[1] || m[2] === '-' || m[2] === '−' || m[4] ? -1 : 1);
    if (Number.isNaN(value)) bad++;
    return unit === '%' ? value / 100 : value;
  });
  if (bad / filled > 0.05) return null;
  const unit = [...units].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  return { values, unit };
}

function parseDates(cells: (Cell | null)[], usDates: boolean): number[] | null {
  const filled = cells.filter((c) => c !== null);
  if (filled.some((c) => typeof c === 'number' || typeof c === 'boolean')) return null;
  let first = 0;
  let second = 0;
  for (const c of filled) {
    const m = typeof c === 'string' && /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/.exec(c.trim());
    if (m) {
      first = Math.max(first, +m[1]);
      second = Math.max(second, +m[2]);
    }
  }
  const monthFirst = first > 12 ? false : second > 12 ? true : usDates;
  let bad = 0;
  const days = cells.map((c) => {
    if (c === null) return NaN;
    const day =
      c instanceof Date
        ? Math.floor(c.getTime() / 86_400_000)
        : parseDay(String(c).trim(), monthFirst);
    if (Number.isNaN(day)) bad++;
    return day;
  });
  return bad / filled.length > 0.05 ? null : days;
}

function parseDay(text: string, monthFirst: boolean): number {
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[T\s].*)?$/.exec(text);
  if (m) return makeDay(+m[1], +m[2], +(m[3] ?? 1));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[,\s].*)?$/.exec(text);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return monthFirst ? makeDay(year, +m[1], +m[2]) : makeDay(year, +m[2], +m[1]);
  }
  m = /^(\d{1,2})[\s-]([a-z]{3,9})\.?[\s,-]+(\d{4})$/i.exec(text);
  if (m) return makeDay(+m[3], monthIndex(m[2]), +m[1]);
  m = /^([a-z]{3,9})\.?\s+(?:(\d{1,2}),?\s+)?(\d{4})$/i.exec(text);
  if (m) return makeDay(+m[3], monthIndex(m[1]), +(m[2] ?? 1));
  return NaN;
}

const monthIndex = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function makeDay(year: number, month: number, day: number): number {
  const time = Date.UTC(year, month - 1, day);
  const d = new Date(time);
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? time / 86_400_000 : NaN;
}

/** First guess at what is worth measuring. People can change all of it in the Data panel. */
export function defaultMeasures(ds: Dataset): Measure[] {
  const measures = ds.fields
    .filter((f) => f.type === 'number')
    .map((f): Measure => {
      const averaged = f.unit === '%' || AVERAGED.test(f.name);
      return {
        id: f.name,
        label:
          averaged && !/average|avg|mean/i.test(f.label) ? `Average ${lower(f.label)}` : f.label,
        kind: averaged ? 'avg' : 'sum',
        field: f.name,
        unit: f.unit,
        better: LOWER_IS_BETTER.test(f.name) ? 'down' : 'up',
      };
    });
  measures.sort((a, b) => priority(b) - priority(a));
  measures.push({ id: '#rows', label: 'Records', kind: 'count', unit: '', better: 'neutral' });
  return measures;
}

function priority(m: Measure): number {
  const main = /revenue|sales|amount|total|income|turnover/i.test(m.label) ? 4 : 0;
  const money = m.unit && m.unit !== '%' ? 2 : 0;
  return main + money + (m.kind === 'sum' ? 1 : 0);
}

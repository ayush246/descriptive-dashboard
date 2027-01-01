import { Context } from './compute';
import { Change, describeChange, formatDay, formatValue } from './format';
import { Filter, Site } from './model';
import { groupBy, selectRows, valueOf } from './query';

/** A place on the globe with its number. */
export interface Spot {
  name: string;
  lat: number;
  lon: number;
  value: number;
  text: string;
  note: string;
  change: Change | null;
  /** 0 to 1. The area of the circle, unless the layer uses shades. */
  weight: number;
  filter: Filter;
}

export interface Layer {
  title: string;
  /** Whether a circle shows its number by size or by shade. */
  by: 'size' | 'shade';
  /** Highest number first. */
  spots: Spot[];
}

/** Puts the first measure of a dataset on the map, for the period its board opens with. */
export function placesOf(ctx: Context, sites: Site[]): Layer {
  const { ds, range, previous } = ctx;
  const m = ctx.measures[0];
  const days = range ? range.to - range.from + 1 : 0;
  const period = days % 7 || days < 14 ? `last ${days} days` : `last ${days / 7} weeks`;
  const about = (what: string) => (range ? `${what}, ${period}` : what);
  const during = (day?: number) =>
    day === undefined || !range || (day >= range.from && day <= range.to);
  const events = sites.filter((s) => s.size !== undefined && during(s.day));
  if (events.length) {
    const spots = events.map((s) => ({
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      value: s.size!,
      text: `M ${s.size!.toFixed(1)}`,
      note: s.day === undefined ? '' : formatDay(s.day),
      change: null,
      filter: s.filter,
    }));
    return { title: about('Magnitude 4.5 and up'), by: 'size', spots: ranked(spots, 4) };
  }
  const field = sites[0]?.filter.field;
  if (!field || !ds.categories[field]) return { title: m.label, by: 'size', spots: [] };
  const { dict } = ds.categories[field];
  const now = groupBy(ds, selectRows(ds, range), m, field);
  const before = previous ? groupBy(ds, selectRows(ds, previous), m, field) : null;
  const spots = sites.flatMap((s) => {
    const code = dict.indexOf(s.filter.values[0]);
    const value = valueOf(now.get(code), m);
    if (value === null || code < 0) return [];
    return {
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      value,
      text: formatValue(value, m.unit),
      note: '',
      change: before && describeChange(value, valueOf(before.get(code), m), m),
      filter: s.filter,
    };
  });
  // Degrees have no true zero, so twice the area would not mean twice as warm.
  const by = m.unit === '°C' ? 'shade' : 'size';
  const least = by === 'shade' ? Math.min(...spots.map((s) => s.value)) : 0;
  return { title: about(m.label), by, spots: ranked(spots, least) };
}

function ranked(spots: Omit<Spot, 'weight'>[], zero: number): Spot[] {
  const top = Math.max(...spots.map((s) => s.value));
  return spots
    .map((s) => ({ ...s, weight: top > zero ? (s.value - zero) / (top - zero) : 1 }))
    .sort((a, b) => b.value - a.value);
}

import { ask } from './ask';
import { compute, Context } from './compute';
import { buildDataset, defaultMeasures } from './dataset';
import { dayToIso, isoToDay } from './format';
import { findInsights } from './insights';
import { LIVE_SOURCES, SNAPSHOT_SOURCES } from './feeds';
import { departureEvent } from './feeds/transit';
import { transactionEvent } from './feeds/bitcoin';
import { postEvent } from './feeds/bluesky';
import { tradeEvent } from './feeds/crypto';
import { topNames } from './feeds/snapshots';
import { wikiEvent } from './feeds/wikipedia';
import { describeChange, formatValue } from './format';
import { placesOf } from './places';
import { LiveEvent, LiveFeed, LiveSource, Sink } from './live';
import { Dataset, Measure } from './model';
import { buckets, contextFor, drivers, previousRange, selectRows, total, valueOf } from './query';
import { sparkPath } from '../ui/spark';
import { sampleDataset, sampleMeasures } from './sample';

const sample = sampleDataset();
const measures = sampleMeasures(sample);

function context(days: number): Context {
  const range = { from: sample.maxDay - days + 1, to: sample.maxDay };
  return { ds: sample, measures, range, previous: previousRange(sample, range), filters: [] };
}

describe('buildDataset', () => {
  const build = (header: string[], ...rows: (string | number)[][]) =>
    buildDataset('t', header, rows);

  it('reads money, percentages, negatives and gaps', () => {
    const ds = build(['Sales', 'Margin rate'], ['$1,200', '12%'], ['($300)', '8%'], ['', 'n/a']);
    expect(ds.numbers['Sales'].slice(0, 2)).toEqual([1200, -300]);
    expect(ds.numbers['Margin rate'][0]).toBeCloseTo(0.12);
    expect(ds.fields.map((f) => f.unit)).toEqual(['$', '%']);
  });

  it('reads decimal commas when the column uses them', () => {
    expect(build(['v'], ['1.234,56'], ['7,5']).numbers['v']).toEqual([1234.56, 7.5]);
    expect(build(['v'], ['1,234'], ['7,500']).numbers['v']).toEqual([1234, 7500]);
  });

  it('works out day-first dates from the column as a whole', () => {
    const ds = build(['date'], ['03/04/2026'], ['25/04/2026']);
    expect(ds.numbers['date'].map(dayToIso)).toEqual(['2026-04-03', '2026-04-25']);
  });

  it('does not add up ids, and tells repeated headers apart', () => {
    const ds = build(['customer_id', 'x', 'x'], [1, 2, 3], [4, 5, 6]);
    expect(ds.fields.map((f) => f.type)).toEqual(['category', 'number', 'number']);
    expect(ds.numbers['x (2)']).toEqual([3, 6]);
  });

  it('averages rates and treats costs as better when lower', () => {
    const [cost, price] = defaultMeasures(
      build(['Cost', 'Unit price'], ['$5', '$2'], ['$6', '$3']),
    );
    expect([cost.kind, cost.better, price.kind]).toEqual(['sum', 'down', 'avg']);
  });
});

describe('query', () => {
  it('counts weeks back from the end and flags a short first one', () => {
    const list = buckets(sample, { from: 100, to: 139 });
    expect(list.at(-1)).toMatchObject({ from: 133, to: 139, partial: false });
    expect(list[0]).toMatchObject({ from: 100, to: 104, partial: true });
  });

  it('has driver effects that add up to the change, for totals and for ratios', () => {
    const ctx = context(91);
    const now = selectRows(sample, ctx.range);
    const before = selectRows(sample, ctx.previous);
    for (const id of ['revenue', 'return-rate', 'delivery_days']) {
      const m = measures.find((x) => x.id === id) as Measure;
      const change = valueOf(total(sample, now, m), m)! - valueOf(total(sample, before, m), m)!;
      const sum = drivers(sample, now, before, m, 'product').reduce(
        (s, d) => s + d.contribution,
        0,
      );
      expect(sum).toBeCloseTo(change, 6);
    }
  });
});

describe('selections', () => {
  it('are kept apart by period, filter and dataset', () => {
    const range = { from: sample.maxDay - 6, to: sample.maxDay };
    const all = selectRows(sample, range);
    const north = selectRows(sample, range, [{ field: 'region', values: ['North'] }]);
    expect(north.length).toBeLessThan(all.length);
    expect(selectRows(sample, range)).toBe(all);
    expect(selectRows({ ...sample }, range)).not.toBe(all);
    expect(selectRows(sample, null).length).toBe(sample.rowCount);
  });
});

describe('insights', () => {
  const found = findInsights(context(91));

  it('finds the events planted in the sample', () => {
    const text = found.map((i) => `${i.title} ${i.detail}`).join('\n');
    expect(text).toContain('Furniture');
    expect(text).toContain('17 Nov');
    expect(text).toMatch(/Paid ads|North/);
  });

  it('does not report a split that is true by definition', () => {
    const rows = Array.from({ length: 200 }, (_, i) => [i % 2 ? 'Buy' : 'Sell', i % 2 ? 5 : 0, 5]);
    const ds = buildDataset('t', ['side', 'bought', 'value'], rows);
    const share: Measure = {
      id: 's',
      label: 'Share',
      kind: 'ratio',
      field: 'bought',
      per: 'value',
      unit: '%',
      better: 'up',
    };
    expect(
      findInsights({ ds, measures: [share], range: null, previous: null, filters: [] }),
    ).toEqual([]);
  });

  it('gives every finding a next step', () => {
    expect(found.every((i) => i.action && i.why)).toBe(true);
  });

  it('reports no changes in steady data', () => {
    const start = isoToDay('2026-01-01');
    const rows = Array.from({ length: 112 }, (_, i) => [
      dayToIso(start + i),
      'AB'[i % 2],
      100 + ((i * 7) % 5),
    ]);
    const ds = buildDataset('flat', ['date', 'team', 'sales'], rows);
    const range = { from: ds.maxDay - 27, to: ds.maxDay };
    expect(
      findInsights({
        ds,
        measures: defaultMeasures(ds),
        range,
        previous: previousRange(ds, range),
        filters: [],
      }),
    ).toEqual([]);
  });
});

describe('ask', () => {
  const parse = (q: string) => ask(q, sample, measures).spec;

  it('picks the chart from the wording', () => {
    expect(parse('revenue by region')).toMatchObject({
      type: 'bar',
      measure: 'revenue',
      by: 'region',
    });
    expect(parse('why did orders drop by channel?')).toMatchObject({
      type: 'drivers',
      measure: 'orders',
      by: 'channel',
    });
    expect(parse('return rate over time by products')).toMatchObject({
      type: 'line',
      measure: 'return-rate',
      split: 'product',
    });
    expect(parse('heatmap of revenue by region and product')).toMatchObject({
      type: 'heatmap',
      by: 'region',
      split: 'product',
    });
  });

  it('turns named values into filters', () => {
    expect(parse('orders for paid ads in North over time')).toMatchObject({
      type: 'line',
      filters: [
        { field: 'region', values: ['North'] },
        { field: 'channel', values: ['Paid ads'] },
      ],
    });
  });

  it('says when it did not understand', () => {
    expect(ask('hello there', sample, measures).understood).toBe(false);
  });
});

describe('compute', () => {
  it('draws averages as lines rather than stacking them', () => {
    const spec = { type: 'stacked' as const, title: '', measure: 'return-rate', split: 'product' };
    expect(compute(spec, context(91)).form).toBe('line');
  });

  it('explains itself when data is missing instead of drawing nothing', () => {
    const spec = { type: 'drivers' as const, title: '', measure: 'revenue', by: 'region' };
    const result = compute(spec, { ...context(91), previous: null });
    expect(result.form).toBe('empty');
    expect(result.caption).toContain('no earlier period');
  });
});

describe('compute for the charts', () => {
  const line = { type: 'line' as const, title: '', measure: measures[0].id };

  it('puts the period before next to a single line, step by step', () => {
    const ctx = context(91);
    const r = compute(line, ctx);
    const old = compute(line, { ...ctx, range: ctx.previous, previous: null });
    expect(r.before).toEqual(old.series[0].values);
    expect(r.table.columns.at(-1)).toBe('Period before');
    expect(r.table.rows.every((row) => row.length === r.table.columns.length)).toBe(true);
    expect(old.before).toBeUndefined();
  });

  it('says whether the change of each row in a table is good', () => {
    const by = Object.keys(sample.categories)[0];
    const r = compute({ type: 'table', title: '', measure: measures[0].id, by }, context(91));
    expect(r.tones).toEqual(
      r.table.rows.map((row) =>
        row[3].startsWith('−') ? 'bad' : row[3][0] === '+' ? 'good' : 'neutral',
      ),
    );
  });

  it('draws small trends through every value and never beyond one', () => {
    const numbers = (d: string) => d.match(/[\d.]+/g)!.map(Number);
    const ys = numbers(sparkPath([5, 1, 9, 9, 2, 3])).filter((_, i) => i % 2);
    expect(Math.min(...ys)).toBe(3);
    expect(Math.max(...ys)).toBe(37);
    expect(sparkPath([4, 4, 4])).not.toContain('NaN');
    expect(sparkPath([1, 2])).toBe('');
  });
});

describe('live', () => {
  const NOW = 1_800_000_000_000;
  let sink: Sink;
  let since = 0;
  const source: LiveSource = {
    ...LIVE_SOURCES[0],
    connect: (from, to) => ((since = from), (sink = to), () => undefined),
  };
  const trade = (id: number, time: number): LiveEvent => ({
    id: `${id}`,
    time,
    codes: [0, 0, 0],
    values: [10, 10, 1],
  });

  beforeEach(() => vi.useFakeTimers({ now: NOW }));
  afterEach(() => vi.useRealTimers());

  it('drops repeats and starts where every coin has history', () => {
    const feed = new LiveFeed(source, () => undefined);
    feed.start();
    [1, 1, 2, 3].forEach((id) => sink.push(trade(id, NOW - 60_000 + id * 10_000)));
    sink.ready(NOW - 45_000);
    const ds = feed.snapshot();
    expect(ds.rowCount).toBe(2);
    expect(ds.minDay).toBe((NOW - 45_000) / 1000);
  });

  it('does not grow without end while nobody looks', () => {
    const feed = new LiveFeed(source, () => undefined);
    feed.start();
    sink.ready(NOW - 60_000);
    for (let i = 0; i < 200_000; i++) sink.push(trade(i, NOW + i));
    const held = feed as unknown as { events: unknown[]; ids: Set<string> };
    expect(held.events.length).toBeLessThanOrEqual(70_001);
    expect(held.ids.size).toBe(held.events.length);
    // What is left is complete: nothing is missing after its first second.
    const ds = feed.snapshot();
    expect(ds.rowCount).toBeGreaterThan(59_000);
    expect(ds.minDay * 1000).toBeGreaterThanOrEqual(NOW + 139_000);
  });

  it('reconnects after a drop and asks only for what it missed', () => {
    const feed = new LiveFeed(source, () => undefined);
    feed.start();
    sink.push(trade(1, NOW - 1000));
    sink.ready(NOW - 60_000);
    sink.lost();
    expect(feed.state).toBe('reconnecting');
    vi.advanceTimersByTime(1000);
    expect(since).toBe(NOW - 6000);
    sink.ready(since);
    expect(feed.state).toBe('live');
    expect(feed.snapshot().minDay).toBe((NOW - 60_000) / 1000);
  });

  it('still asks for all of the history when loading it failed the first time', () => {
    const feed = new LiveFeed(source, () => undefined);
    feed.start();
    const first = since;
    sink.push(trade(1, NOW));
    sink.lost();
    vi.advanceTimersByTime(1000);
    expect(since).toBe(first + 1000);
  });

  it('reads the taker side of a trade and skips test messages', () => {
    const base = { trade_id: 1, size: '2', price: '100', time: '2026-01-01T00:00:00Z' };
    expect(tradeEvent(0, { ...base, side: 'sell' })).toMatchObject({
      codes: [0, 1, 0],
      values: [200, 200, 1],
    });
    expect(tradeEvent(0, { ...base, side: 'buy' }).values).toEqual([200, 0, 1]);
    const change = {
      type: 'edit',
      bot: true,
      server_name: 'xx.wikipedia.org',
      length: { old: 9, new: 4 },
    };
    const meta = { id: 'a', dt: base.time, domain: 'xx.wikipedia.org' };
    expect(wikiEvent({ ...change, meta })).toMatchObject({ codes: [7, 0, 1], values: [1, 1, 5] });
    expect(wikiEvent({ ...change, meta: { ...meta, domain: 'canary' } })).toBeNull();
  });

  it('keeps live points on fixed marks as the period slides', () => {
    const ds = { ...sample, live: true };
    const marks = (from: number) => buckets(ds, { from, to: from + 299 }).map((b) => b.from);
    expect(marks(1005).slice(0, 59)).toEqual(marks(1000).slice(1));
  });
});

describe('feeds', () => {
  it('counts a post without keeping its text or author', () => {
    const record = {
      text: 'secret words',
      langs: ['pt-BR'],
      reply: {},
      embed: { $type: 'app.bsky.embed.images' },
    };
    const event = postEvent({
      time_us: 5000,
      kind: 'commit',
      did: 'did:me',
      commit: { operation: 'create', rkey: 'k', record },
    });
    expect(event).toMatchObject({ time: 5, codes: [2, 1, 1], values: [1, 1, 12] });
    expect(JSON.stringify(event)).not.toMatch(/secret|did:me/);
    expect(
      postEvent({
        time_us: 1,
        kind: 'commit',
        did: 'x',
        commit: { operation: 'delete', rkey: 'k' },
      }),
    ).toBeNull();
  });

  it('turns "seconds ahead" into minutes late', () => {
    const at = { tst: '2026-01-01T00:00:00Z', oper: 1, veh: 2 };
    const topic = (mode: string) => `/hfp/v2/journey/ongoing/dep/${mode}/0012/1`;
    expect(departureEvent(topic('tram'), { ...at, dl: -240 })).toMatchObject({
      codes: [1, 3],
      values: [1, 1, 4],
    });
    expect(departureEvent(topic('ubus'), { ...at, dl: 90 })).toMatchObject({
      codes: [0, 0],
      values: [1, 0, -1.5],
    });
    expect(departureEvent(topic('bus'), { ...at, dl: null })).toBeNull();
  });

  it('works out the fee of a payment, and leaves it empty when an input is unknown', () => {
    const tx = (value: number) => ({
      hash: 'h',
      size: 200,
      inputs: [{ prev_out: { value, addr: 'bc1q' } }],
      out: [{ value: 5_000_000 }],
    });
    expect(transactionEvent(tx(5_000_400), 1)).toMatchObject({
      codes: [1, 1, 0],
      values: [0.05, 1, 400, 200],
    });
    expect(transactionEvent(tx(0), 1).values[2]).toBeNaN();
  });

  it('writes units where they belong and compares degrees in degrees', () => {
    expect([formatValue(12_300, '$'), formatValue(8.4, 'min'), formatValue(-3, '°C')]).toEqual([
      '$12.3K',
      '8.4 min',
      '−3°C',
    ]);
    const t: Measure = {
      id: 't',
      label: 'T',
      kind: 'avg',
      field: 't',
      unit: '°C',
      better: 'neutral',
    };
    expect(describeChange(1, -1, t)).toMatchObject({ size: '2°C', direction: 'up' });
  });

  it('folds rare names together', () => {
    expect(topNames(['a', 'a', 'b', 'Other', 'Other'], 1, 'Other')).toEqual([
      'a',
      'a',
      'Other',
      'Other',
      'Other',
    ]);
  });
});

describe('insights on made-up edge cases', () => {
  const start = isoToDay('2026-01-01');
  const days = Array.from({ length: 56 }, (_, i) => i);
  const run = (ds: Dataset, list: Measure[]) => {
    const range = { from: ds.maxDay - 27, to: ds.maxDay };
    return findInsights({
      ds,
      measures: list,
      range,
      previous: previousRange(ds, range),
      filters: [],
    });
  };

  it('calls a day without rows a gap in the data, not a collapse', () => {
    const rows = days.filter((i) => i !== 40).map((i) => [dayToIso(start + i), 100 + (i % 5)]);
    const ds = buildDataset('t', ['date', 'sales'], rows);
    const titles = run(ds, defaultMeasures(ds)).map((i) => i.title);
    expect(titles).toContain('No data for 10 Feb');
    expect(titles.join()).not.toContain('Unusually low');
  });

  it('never explains a number with groups made from it, or with leftovers', () => {
    const rows = days.flatMap((i) => [
      [dayToIso(start + i), 'Big', 'Other', i > 27 ? 90 : 50 + (i % 3)],
      [dayToIso(start + i), 'Small', 'Oslo', 5 + (i % 2)],
    ]);
    const ds = buildDataset('t', ['date', 'band', 'place', 'sales'], rows);
    ds.fields[1].bandOf = ['sales'];
    const found = run(ds, defaultMeasures(ds));
    expect(found[0].title).toContain('Sales up');
    expect(JSON.stringify(found)).not.toMatch(/in Big|in Other/);
  });

  it('does not call a part worse than the rest on a handful of rows', () => {
    const make = (each: number) =>
      buildDataset(
        't',
        ['date', 'team', 'cost', 'size'],
        days.slice(0, each).flatMap((i) => [
          [dayToIso(start + 55 - i), 'Red', 900, 1000],
          [dayToIso(start + 55 - i), 'Blue', 300, 1000],
        ]),
      );
    const ratio: Measure = {
      id: 'r',
      label: 'Cost per size',
      kind: 'ratio',
      field: 'cost',
      per: 'size',
      unit: '',
      better: 'down',
    };
    const kinds = (each: number) => run(make(each), [ratio]).map((i) => i.kind);
    expect(kinds(5)).not.toContain('outlier');
    expect(kinds(20)).toContain('outlier');
  });

  it('has a valid board planned for every feed', () => {
    for (const source of [...LIVE_SOURCES, ...SNAPSHOT_SOURCES]) {
      const ids = source.measures.map((m) => m.id);
      expect(source.charts.every((c) => ids.includes(c.measure))).toBe(true);
    }
  });
});

describe('places', () => {
  const day = (n: number) => dayToIso(20_000 + n);
  const rows = Array.from({ length: 28 }, (_, i) => [
    [day(i), 'Cairo', i < 14 ? 20 : 40],
    [day(i), 'Tokyo', 10],
  ]).flat();
  const city = (name: string, lat: number, lon: number) => ({
    name,
    lat,
    lon,
    filter: { field: 'city', values: [name] },
  });
  const sites = [city('Tokyo', 35, 139), city('Cairo', 30, 31), city('Atlantis', 0, 0)];
  const build = (unit: string) => {
    const ds = buildDataset('air', ['date', 'city', 'pm'], rows);
    const m: Measure = { id: 'pm', label: 'PM', kind: 'avg', field: 'pm', unit, better: 'down' };
    return contextFor(ds, [m], '7d');
  };

  it('ranks cities with their change and leaves out those without data', () => {
    const layer = placesOf(build(''), sites);
    expect(layer).toMatchObject({ title: 'PM, last 7 days', by: 'size' });
    expect(layer.spots.map((s) => [s.name, s.value, s.weight])).toEqual([
      ['Cairo', 40, 1],
      ['Tokyo', 10, 0.25],
    ]);
  });

  it('shades temperatures instead of sizing them, as they have no true zero', () => {
    const layer = placesOf(build('°C'), sites);
    expect(layer.by).toBe('shade');
    expect(layer.spots.map((s) => s.weight)).toEqual([1, 0]);
  });

  it('shows only events of the period, strongest first', () => {
    const quake = (size: number, n: number) => ({ ...city('x', 0, 0), size, day: 20_000 + n });
    const layer = placesOf(build(''), [quake(5, 25), quake(6, 27), quake(7, 3)]);
    expect(layer.spots.map((s) => s.text)).toEqual(['M 6.0', 'M 5.0']);
  });
});

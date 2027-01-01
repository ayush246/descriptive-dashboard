import { buildDataset, Cell } from '../dataset';
import { dayToIso } from '../format';
import { Credit, measure } from '../live';
import { ChartPlan, Dataset, Measure, Preset, Site } from '../model';

/** Public data that is published by the day and fetched when it is opened. */
export interface SnapshotSource {
  id: string;
  name: string;
  topic: string;
  credit: Credit;
  preset: Preset;
  measures: Measure[];
  units: Record<string, string>;
  /** Categories made from a number: the category, then the number fields. */
  bands?: Record<string, string[]>;
  charts: ChartPlan[];
  /** The first row holds the column names. */
  load(): Promise<Cell[][]>;
  /** Places to show on the globe. Asked for after loading. */
  sites?(): Site[];
}

export async function loadSnapshot(source: SnapshotSource): Promise<Dataset> {
  const [header, ...rows] = await source.load();
  const ds = buildDataset(source.name, header as string[], rows);
  if (!ds.rowCount) throw new Error('No data');
  return {
    ...ds,
    id: source.id,
    sites: source.sites?.(),
    fields: ds.fields.map((f) => ({
      ...f,
      unit: source.units[f.name] ?? f.unit,
      bandOf: source.bands?.[f.name],
    })),
  };
}

const today = (): number => Math.floor(Date.now() / 86_400_000);
const daysAgo = (n: number): string => dayToIso(today() - n);

const KEEP = 'feeds';
const FRESH = 15 * 60_000;
const AGE = 'x-kept-at';

/**
 * Daily data hardly changes, and these services refuse people who ask too often. So an answer is
 * kept in the browser for a while, and an older one is still used when the service refuses.
 */
async function get<T>(url: string): Promise<T> {
  // Missing on plain http, and refused in some private windows.
  const kept = await globalThis.caches?.open(KEEP).catch(() => undefined);
  const old = await kept?.match(url);
  if (old && Date.now() - Number(old.headers.get(AGE)) < FRESH) return (await old.json()) as T;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(25_000) });
    if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
    const text = await response.text();
    const data = JSON.parse(text) as T;
    void kept
      ?.put(url, new Response(text, { headers: { [AGE]: `${Date.now()}` } }))
      .then(() => tidy(kept))
      .catch(() => undefined);
    return data;
  } catch (error) {
    if (old) return (await old.json()) as T;
    throw error;
  }
}

/** Most addresses hold a date, so yesterday's answers would never be asked for again. */
async function tidy(kept: Cache): Promise<void> {
  for (const request of await kept.keys()) {
    const at = Number((await kept.match(request))?.headers.get(AGE));
    if (Date.now() - at > 86_400_000) await kept.delete(request);
  }
}

/** Keeps the most common names and calls the rest "Other". */
export function topNames(names: string[], keep: number, other: string): string[] {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const top = new Set(
    [...counts]
      .filter(([n]) => n !== other)
      .sort((a, b) => b[1] - a[1])
      .slice(0, keep)
      .map(([n]) => n),
  );
  return names.map((n) => (top.has(n) ? n : other));
}

// ---- Earthquakes ----

interface Quakes {
  features: {
    properties: { mag: number | null; place: string | null; time: number; type: string };
    geometry: { coordinates: number[] };
  }[];
}

/** Strong enough to be felt widely. The feed is complete worldwide from about here. */
const STRONG = 4.5;
let strongQuakes: Site[] = [];

const STATES: Record<string, string> = { CA: 'California', NV: 'Nevada' };

const earthquakes: SnapshotSource = {
  id: 'feed-quakes',
  name: 'Earthquakes',
  topic: 'Nature',
  credit: { text: 'US Geological Survey', url: 'https://earthquake.usgs.gov' },
  preset: '7d',
  units: { depth: 'km' },
  bands: { strength: ['magnitude', 'strong'], depth_band: ['depth'] },
  sites: () => strongQuakes,
  charts: [
    { type: 'stacked', measure: 'quakes', split: 'region' },
    { type: 'bar', measure: 'quakes', by: 'region' },
    { type: 'heatmap', measure: 'quakes', by: 'region', split: 'strength' },
    { type: 'drivers', measure: 'quakes', by: 'region' },
    { type: 'bar', measure: 'depth', by: 'region' },
    { type: 'table', measure: 'magnitude', by: 'region' },
  ],
  measures: [
    measure('quakes', 'Earthquakes', 'sum', '', 'neutral', 'quakes'),
    measure(
      'strong-share',
      'Share of magnitude 4 and up',
      'ratio',
      '%',
      'down',
      'strong',
      'quakes',
    ),
    measure('magnitude', 'Magnitude', 'avg', '', 'neutral', 'magnitude'),
    measure('depth', 'Depth', 'avg', 'km', 'neutral', 'depth'),
  ],
  async load() {
    const { features } = await get<Quakes>(
      'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson',
    );
    // Today is not over yet, and a part day would look like a drop. The oldest day is cut short too.
    const list = features.filter((f) => {
      const age = today() - Math.floor(f.properties.time / 86_400_000);
      return (
        f.properties.type === 'earthquake' && f.properties.mag !== null && age >= 1 && age <= 29
      );
    });
    const places = list.map((f) => {
      const place = f.properties.place?.includes(',')
        ? f.properties.place.split(',').pop()!.trim()
        : 'Elsewhere';
      return STATES[place] ?? place;
    });
    const regions = topNames(places, 11, 'Elsewhere');
    strongQuakes = list.flatMap((f, i) =>
      f.properties.mag! < STRONG
        ? []
        : {
            name: f.properties.place ?? 'Unnamed place',
            lat: f.geometry.coordinates[1],
            lon: f.geometry.coordinates[0],
            filter: { field: 'region', values: [regions[i]] },
            size: f.properties.mag!,
            day: Math.floor(f.properties.time / 86_400_000),
          },
    );
    return [
      ['date', 'region', 'strength', 'depth_band', 'quakes', 'strong', 'magnitude', 'depth'],
      ...list.map((f, i) => {
        const mag = f.properties.mag!;
        const depth = f.geometry.coordinates[2];
        return [
          new Date(f.properties.time),
          regions[i],
          mag < 2 ? 'Under 2' : mag < 4 ? '2 to 4' : '4 and up',
          depth < 10 ? 'Shallow (under 10 km)' : depth < 70 ? '10 to 70 km' : 'Deep (over 70 km)',
          1,
          mag >= 4 ? 1 : 0,
          mag,
          depth,
        ];
      }),
    ];
  },
};

// ---- Weather and air ----

const CITIES: [string, string, number, number][] = [
  ['London', 'Europe', 51.51, -0.13],
  ['Madrid', 'Europe', 40.42, -3.7],
  ['Delhi', 'Asia', 28.61, 77.21],
  ['Tokyo', 'Asia', 35.68, 139.69],
  ['Singapore', 'Asia', 1.35, 103.82],
  ['New York', 'Americas', 40.71, -74.01],
  ['São Paulo', 'Americas', -23.55, -46.63],
  ['Cairo', 'Africa', 30.04, 31.24],
  ['Nairobi', 'Africa', -1.29, 36.82],
  ['Sydney', 'Oceania', -33.87, 151.21],
];
const citySites = (): Site[] =>
  CITIES.map(([name, , lat, lon]) => ({
    name,
    lat,
    lon,
    filter: { field: 'city', values: [name] },
  }));
const PLACES = `latitude=${CITIES.map((c) => c[2]).join()}&longitude=${CITIES.map((c) => c[3]).join()}`;
const openMeteo: Credit = { text: 'Open-Meteo, CC BY 4.0', url: 'https://open-meteo.com' };

type Columns = Record<string, (number | null)[]> & { time: string[] };

const weather: SnapshotSource = {
  id: 'feed-weather',
  name: 'World weather',
  topic: 'Weather',
  credit: openMeteo,
  preset: '52w',
  sites: citySites,
  units: { temperature: '°C', rain: 'mm', wind: 'km/h', sunshine: 'h' },
  bands: { conditions: ['rain'] },
  charts: [
    { type: 'line', measure: 'temperature', split: 'region' },
    { type: 'drivers', measure: 'temperature', by: 'city' },
    { type: 'heatmap', measure: 'rain', by: 'city', split: 'conditions' },
    { type: 'bar', measure: 'sunshine', by: 'city' },
    { type: 'bar', measure: 'rain', by: 'city' },
    { type: 'table', measure: 'temperature', by: 'city' },
  ],
  measures: [
    measure('temperature', 'Temperature', 'avg', '°C', 'neutral', 'temperature'),
    measure('rain', 'Daily rain', 'avg', 'mm', 'neutral', 'rain'),
    measure('sunshine', 'Daily sunshine', 'avg', 'h', 'up', 'sunshine'),
    measure('wind', 'Top wind', 'avg', 'km/h', 'neutral', 'wind'),
  ],
  async load() {
    const list = await get<{ daily: Columns }[]>(
      `https://archive-api.open-meteo.com/v1/archive?${PLACES}&start_date=${daysAgo(735)}&end_date=${daysAgo(2)}` +
        '&daily=temperature_2m_mean,precipitation_sum,wind_speed_10m_max,sunshine_duration&timezone=auto',
    );
    // The newest days arrive city by city. Stop where all of them have data.
    const last = Math.min(
      ...list.map(({ daily }) => {
        let i = daily.time.length - 1;
        while (i > 0 && daily['temperature_2m_mean'][i] === null) i--;
        return i;
      }),
    );
    return [
      ['date', 'city', 'region', 'conditions', 'temperature', 'rain', 'wind', 'sunshine'],
      ...list.flatMap(({ daily }, c) =>
        daily.time.slice(0, last + 1).map((date, i) => {
          const rain = daily['precipitation_sum'][i];
          const sun = daily['sunshine_duration'][i];
          return [
            date,
            CITIES[c][0],
            CITIES[c][1],
            rain === null ? null : rain < 1 ? 'Dry' : rain < 10 ? 'Some rain' : 'Heavy rain',
            daily['temperature_2m_mean'][i],
            rain,
            daily['wind_speed_10m_max'][i],
            sun === null ? null : sun / 3600,
          ];
        }),
      ),
    ];
  },
};

const PARTS = ['Night', 'Morning', 'Afternoon', 'Evening'];

const air: SnapshotSource = {
  id: 'feed-air',
  name: 'Air quality',
  topic: 'Health',
  credit: openMeteo,
  preset: '4w',
  sites: citySites,
  units: { pm25: 'µg/m³', ozone: 'µg/m³', no2: 'µg/m³' },
  charts: [
    { type: 'line', measure: 'pm25', split: 'region' },
    { type: 'drivers', measure: 'pm25', by: 'city' },
    { type: 'heatmap', measure: 'pm25', by: 'city', split: 'time_of_day' },
    { type: 'bar', measure: 'over', by: 'city' },
    { type: 'bar', measure: 'ozone', by: 'time_of_day' },
    { type: 'table', measure: 'no2', by: 'city' },
  ],
  measures: [
    measure('pm25', 'Fine particles (PM2.5)', 'avg', 'µg/m³', 'down', 'pm25'),
    measure('over', 'Time above 15 µg/m³', 'ratio', '%', 'down', 'over', 'readings'),
    measure('no2', 'Nitrogen dioxide', 'avg', 'µg/m³', 'down', 'no2'),
    measure('ozone', 'Ozone', 'avg', 'µg/m³', 'down', 'ozone'),
  ],
  async load() {
    const list = await get<{ hourly: Columns }[]>(
      `https://air-quality-api.open-meteo.com/v1/air-quality?${PLACES}&hourly=pm2_5,nitrogen_dioxide,ozone` +
        `&start_date=${daysAgo(85)}&end_date=${daysAgo(2)}&timezone=auto`,
    );
    const rows: Cell[][] = [
      ['date', 'city', 'region', 'time_of_day', 'pm25', 'no2', 'ozone', 'over', 'readings'],
    ];
    list.forEach(({ hourly }, c) =>
      hourly.time.forEach((time, i) => {
        const pm = hourly['pm2_5'][i];
        if (pm === null) return;
        const part = PARTS[Math.floor(+time.slice(11, 13) / 6)];
        rows.push([
          time,
          CITIES[c][0],
          CITIES[c][1],
          part,
          pm,
          hourly['nitrogen_dioxide'][i],
          hourly['ozone'][i],
          pm > 15 ? 1 : 0,
          1,
        ]);
      }),
    );
    return rows;
  },
};

// ---- UK electricity ----

const RENEWABLE = ['wind', 'solar', 'hydro'];
const FOSSIL = ['gas', 'coal'];

const electricity: SnapshotSource = {
  id: 'feed-power',
  name: 'UK electricity',
  topic: 'Energy',
  credit: { text: 'NESO Carbon Intensity API, CC BY 4.0', url: 'https://carbonintensity.org.uk' },
  preset: '4w',
  units: { hours: 'h' },
  charts: [
    { type: 'stacked', measure: 'hours', split: 'fuel' },
    { type: 'bar', measure: 'hours', by: 'fuel' },
    { type: 'line', measure: 'renewable', split: 'time_of_day' },
    { type: 'drivers', measure: 'hours', by: 'fuel' },
    { type: 'heatmap', measure: 'hours', by: 'fuel', split: 'time_of_day' },
    { type: 'table', measure: 'fossil', by: 'time_of_day' },
  ],
  measures: [
    measure('renewable', 'Renewable share', 'ratio', '%', 'up', 'renewable', 'hours'),
    measure('fossil', 'Fossil share', 'ratio', '%', 'down', 'fossil', 'hours'),
    // The API gives percentages. Half an hour at 40% wind counts as 0.2 hours supplied by wind.
    measure('hours', 'Hours supplied', 'sum', 'h', 'neutral', 'hours'),
  ],
  async load() {
    type Mix = { data: { from: string; generationmix: { fuel: string; perc: number }[] }[] };
    // One request may cover two weeks at most.
    const parts = await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        get<Mix>(
          `https://api.carbonintensity.org.uk/generation/${daysAgo(13 + i * 13)}T00:00Z/${daysAgo(i * 13)}T00:00Z`,
        ),
      ),
    );
    const sums = new Map<string, number>();
    const seen = new Set<string>();
    for (const slot of parts.flatMap((p) => p.data)) {
      // Ranges overlap by a slot, and the first one starts the evening before.
      if (seen.has(slot.from) || slot.from >= daysAgo(0) || slot.from < daysAgo(65)) continue;
      seen.add(slot.from);
      const part = PARTS[Math.floor(+slot.from.slice(11, 13) / 6)];
      for (const { fuel, perc } of slot.generationmix) {
        const key = `${slot.from.slice(0, 10)}|${part}|${fuel}`;
        sums.set(key, (sums.get(key) ?? 0) + (perc / 100) * 0.5);
      }
    }
    return [
      ['date', 'time_of_day', 'fuel', 'hours', 'renewable', 'fossil'],
      ...[...sums].map(([key, hours]) => {
        const [date, part, fuel] = key.split('|');
        const name =
          fuel === 'other' ? 'Unspecified' : fuel.charAt(0).toUpperCase() + fuel.slice(1);
        return [
          date,
          part,
          name,
          hours,
          RENEWABLE.includes(fuel) ? hours : 0,
          FOSSIL.includes(fuel) ? hours : 0,
        ];
      }),
    ];
  },
};

// ---- Exchange rates ----

const CURRENCIES: Record<string, [string, string]> = {
  EUR: ['Euro', 'Europe'],
  GBP: ['British pound', 'Europe'],
  CHF: ['Swiss franc', 'Europe'],
  SEK: ['Swedish krona', 'Europe'],
  JPY: ['Japanese yen', 'Asia Pacific'],
  INR: ['Indian rupee', 'Asia Pacific'],
  CNY: ['Chinese yuan', 'Asia Pacific'],
  AUD: ['Australian dollar', 'Asia Pacific'],
  BRL: ['Brazilian real', 'Americas and Africa'],
  MXN: ['Mexican peso', 'Americas and Africa'],
  CAD: ['Canadian dollar', 'Americas and Africa'],
  ZAR: ['South African rand', 'Americas and Africa'],
};

const currencies: SnapshotSource = {
  id: 'feed-fx',
  name: 'Exchange rates',
  topic: 'Money',
  credit: { text: 'Frankfurter, from central banks', url: 'https://frankfurter.dev' },
  preset: '13w',
  units: { move: '%' },
  charts: [
    { type: 'line', measure: 'strength', split: 'region' },
    { type: 'drivers', measure: 'strength', by: 'currency' },
    { type: 'bar', measure: 'move', by: 'currency' },
    { type: 'line', measure: 'move' },
    { type: 'table', measure: 'strength', by: 'currency' },
    { type: 'bar', measure: 'strength', by: 'currency' },
  ],
  measures: [
    measure('strength', 'Dollar value index', 'avg', '', 'up', 'strength'),
    measure('move', 'Daily swing', 'avg', '%', 'down', 'move'),
  ],
  async load() {
    const { rates } = await get<{ rates: Record<string, Record<string, number>> }>(
      `https://api.frankfurter.dev/v1/${daysAgo(735)}..${daysAgo(1)}?base=USD&symbols=${Object.keys(CURRENCIES).join()}`,
    );
    const days = Object.keys(rates).sort();
    return [
      ['date', 'currency', 'region', 'strength', 'move'],
      ...Object.entries(CURRENCIES).flatMap(([code, [name, region]]) => {
        const known = days.filter((d) => rates[d][code]);
        const start = rates[known[0]]?.[code];
        return known.map((d, i) => [
          d,
          name,
          region,
          (start / rates[d][code]) * 100,
          i ? Math.abs(rates[known[i - 1]][code] / rates[d][code] - 1) : null,
        ]);
      }),
    ];
  },
};

// ---- Hacker News ----

interface Stories {
  hits: {
    title: string;
    url?: string;
    points: number;
    num_comments: number;
    created_at_i: number;
  }[];
}

const hackerNews: SnapshotSource = {
  id: 'feed-news',
  name: 'Tech news',
  topic: 'News',
  credit: { text: 'Hacker News, via Algolia', url: 'https://hn.algolia.com/api' },
  preset: '7d',
  units: {},
  charts: [
    { type: 'line', measure: 'points' },
    { type: 'bar', measure: 'points', by: 'site' },
    { type: 'stacked', measure: 'stories', split: 'kind' },
    { type: 'drivers', measure: 'points', by: 'site' },
    { type: 'heatmap', measure: 'points-each', by: 'site', split: 'kind' },
    { type: 'table', measure: 'comments', by: 'site' },
  ],
  measures: [
    measure('points', 'Points', 'sum', '', 'up', 'points'),
    measure('stories', 'Stories', 'sum', '', 'up', 'stories'),
    measure('comments', 'Comments', 'sum', '', 'up', 'comments'),
    measure('points-each', 'Points per story', 'ratio', '', 'up', 'points', 'stories'),
  ],
  async load() {
    const list: Stories['hits'] = [];
    // Votes take a day or two to come in, so the newest stories cannot be compared yet.
    let before = (today() - 1) * 86_400;
    for (let page = 0; page < 3; page++) {
      const { hits } = await get<Stories>(
        `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=1000&attributesToRetrieve=title,url,points,num_comments,created_at_i&attributesToHighlight=&numericFilters=points>20,created_at_i<${before}`,
      );
      list.push(...hits);
      if (!hits.length) break;
      before = hits[hits.length - 1].created_at_i;
    }
    // The oldest day was cut off by the page size.
    const firstWhole = Math.floor(before / 86_400) + 1;
    const whole = list.filter((h) => h.created_at_i >= firstWhole * 86_400);
    const sites = topNames(
      whole.map((h) => (h.url ? new URL(h.url).hostname.replace(/^www\./, '') : 'No link')),
      9,
      'Other sites',
    );
    return [
      ['date', 'kind', 'site', 'weekday', 'points', 'comments', 'stories'],
      ...whole.map((h, i) => {
        const date = new Date(h.created_at_i * 1000);
        const kind = /^(Ask|Show) HN/.exec(h.title)?.[0] ?? (h.url ? 'Article' : 'Discussion');
        const weekend = date.getUTCDay() % 6 === 0;
        return [date, kind, sites[i], weekend ? 'Weekend' : 'Weekday', h.points, h.num_comments, 1];
      }),
    ];
  },
};

export const SNAPSHOT_SOURCES: SnapshotSource[] = [
  weather,
  air,
  earthquakes,
  electricity,
  currencies,
  hackerNews,
];

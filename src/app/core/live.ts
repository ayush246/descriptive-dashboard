import { Better, ChartPlan, Dataset, Field, Measure, Preset } from './model';

/** One thing that happened: when, which value of each category, and the numbers that go with it. */
export interface LiveEvent {
  id: string;
  time: number;
  codes: number[];
  values: number[];
}

export interface Sink {
  push(event: LiveEvent): void;
  /** History is in. `from` is the moment from which nothing is missing. */
  ready(from: number): void;
  lost(): void;
}

export interface Credit {
  text: string;
  url: string;
}

export interface LiveSource {
  id: string;
  name: string;
  topic: string;
  credit: Credit;
  /** How far back to load on connecting, in ms. */
  history: number;
  preset: Preset;
  categories: { name: string; label: string; dict: string[]; bandOf?: string[] }[];
  charts: ChartPlan[];
  numbers: { name: string; label: string; unit: string }[];
  measures: Measure[];
  /** Delivers events from `since` onwards. Returns a function that disconnects. */
  connect(since: number, sink: Sink): () => void;
}

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;

export const measure = (
  id: string,
  label: string,
  kind: Measure['kind'],
  unit: string,
  better: Better,
  field: string,
  per?: string,
): Measure => ({ id, label, kind, unit, better, field, per });

/** Calls `silent` when nothing has arrived for a while: dead connections often do not say so. */
export function watchdog(limit: number, silent: () => void) {
  let last = Date.now();
  const timer = setInterval(() => {
    if (Date.now() - last > limit) {
      clearInterval(timer);
      silent();
    }
  }, 2000);
  return { seen: () => void (last = Date.now()), stop: () => clearInterval(timer) };
}

// ---- Buffer ----

const KEEP = 31 * MINUTE;
const MAX_EVENTS = 60_000;
const TIDY = 10_000;
/** Events can arrive slightly out of order, so the newest moments are held back. */
const SETTLE = 2;

export type LiveState = 'connecting' | 'live' | 'reconnecting';

/** Keeps the recent past of one source in memory, and keeps the connection up. */
export class LiveFeed {
  state: LiveState = 'connecting';
  private events: LiveEvent[] = [];
  private ids = new Set<string>();
  /** Nothing is missing from here on. */
  private from = 0;
  private newest = 0;
  private attempt = 0;
  private pushed = 0;
  private disconnect?: () => void;
  private retry?: ReturnType<typeof setTimeout>;

  constructor(
    readonly source: LiveSource,
    public changed: () => void = () => undefined,
  ) {}

  start(): void {
    const horizon = Date.now() - this.source.history;
    // After a long gap the old events no longer connect to the new ones.
    if (this.newest < horizon) this.reset();
    // Until history has loaded once, ask for all of it: early live events do not replace it.
    const since = this.from ? this.newest - 5 * SECOND : horizon;
    this.disconnect = this.source.connect(since, {
      push: (event) => this.push(event),
      ready: (from) => {
        if (!this.from || from > since) this.from = from;
        this.attempt = 0;
        this.setState('live');
      },
      lost: () => {
        this.disconnect?.();
        this.setState(this.from ? 'reconnecting' : 'connecting');
        clearTimeout(this.retry);
        this.retry = setTimeout(() => this.start(), Math.min(30, 2 ** this.attempt++) * SECOND);
      },
    });
  }

  stop(): void {
    clearTimeout(this.retry);
    this.disconnect?.();
  }

  /** The last whole second that is safe to show. */
  get through(): number {
    return Math.floor(this.newest / SECOND) - SETTLE;
  }

  /** False until there is enough to draw, which takes some seconds for feeds that have no history. */
  get usable(): boolean {
    return this.from > 0 && this.through - Math.ceil(this.from / SECOND) >= 8;
  }

  /** Events per second over the last 10 seconds shown. */
  rate(): number {
    const to = this.through;
    return (
      this.events.filter((e) => e.time >= (to - 10) * SECOND && e.time < to * SECOND).length / 10
    );
  }

  snapshot(): Dataset {
    this.prune();
    const { categories, numbers } = this.source;
    const field = (name: string, label: string, type: Field['type'], unit = ''): Field => ({
      name,
      label,
      type,
      unit,
      missing: 0,
    });
    return {
      id: this.source.id,
      name: this.source.name,
      live: true,
      rowCount: this.events.length,
      fields: [
        field('time', 'Time', 'date'),
        ...categories.map((c) => ({ ...field(c.name, c.label, 'category'), bandOf: c.bandOf })),
        ...numbers.map((n) => field(n.name, n.label, 'number', n.unit)),
      ],
      numbers: Object.fromEntries([
        ['time', this.events.map((e) => Math.floor(e.time / SECOND))],
        ...numbers.map((n, i) => [n.name, this.events.map((e) => e.values[i])]),
      ]),
      categories: Object.fromEntries(
        categories.map((c, i) => [
          c.name,
          { dict: c.dict, codes: this.events.map((e) => e.codes[i]) },
        ]),
      ),
      dateField: 'time',
      minDay: Math.ceil(this.from / SECOND),
      maxDay: this.through,
    };
  }

  private push(event: LiveEvent): void {
    if (this.ids.has(event.id) || Number.isNaN(event.time) || event.codes[0] < 0) return;
    this.ids.add(event.id);
    this.events.push(event);
    this.newest = Math.max(this.newest, event.time);
    // Nobody asks for a snapshot while the feed is paused or the tab is hidden, so tidy up here too.
    if (++this.pushed % TIDY === 0) this.prune();
  }

  private prune(): void {
    this.from = Math.max(this.from, this.newest - KEEP);
    if (this.events.length > MAX_EVENTS) {
      const times = this.events.map((e) => e.time).sort((a, b) => b - a);
      this.from = Math.max(this.from, times[MAX_EVENTS]);
    }
    if (!this.events.some((e) => e.time < this.from)) return;
    this.events = this.events.filter((e) => e.time >= this.from);
    this.ids = new Set(this.events.map((e) => e.id));
  }

  private reset(): void {
    this.events = [];
    this.ids.clear();
    this.from = this.newest = 0;
  }

  private setState(state: LiveState): void {
    this.state = state;
    this.changed();
  }
}

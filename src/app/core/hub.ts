import { Injectable, computed, signal } from '@angular/core';
import { Context } from './compute';
import { findSource, LIVE_SOURCES, SNAPSHOT_SOURCES } from './feeds';
import { loadSnapshot, SnapshotSource } from './feeds/snapshots';
import { findInsights, headline } from './insights';
import { LiveFeed } from './live';
import { Change, describeChange, formatValue } from './format';
import { Dataset, Insight } from './model';
import { Layer, placesOf } from './places';
import { buckets, contextFor, selectRows, series, total, valueOf } from './query';

/** What the overview shows for one feed. */
export interface Preview {
  state: 'loading' | 'ready' | 'failed';
  label: string;
  value: string;
  change: Change | null;
  trend: number[];
  finding: Insight | null;
  summary: string;
  rate: number;
}

const EMPTY: Preview = {
  state: 'loading',
  label: '',
  value: '',
  change: null,
  trend: [],
  finding: null,
  summary: '',
  rate: 0,
};

const REFRESH = 4000;
/** Findings are kept longer than numbers, so there is time to read them. */
const FINDING_TURNS = 4;
const FRESH = 15 * 60_000;
const GIVE_UP = 30_000;

/** Runs every feed at once for the overview, and hands one over when its board is opened. */
@Injectable({ providedIn: 'root' })
export class Hub {
  private readonly previews = signal<Record<string, Preview>>({});
  private readonly maps = signal<Record<string, Layer>>({});
  private readonly feeds = new Map<string, LiveFeed>();
  private readonly datasets = new Map<string, { at: number; data: Promise<Dataset> }>();
  private timer?: ReturnType<typeof setInterval>;
  private turn = 0;
  private began = 0;
  private leaving?: ReturnType<typeof setTimeout>;

  readonly ready = computed(
    () => Object.values(this.previews()).filter((p) => p.state === 'ready').length,
  );
  /** Events a second over all streams. */
  readonly rate = computed(() =>
    Object.values(this.previews()).reduce((sum, p) => sum + p.rate, 0),
  );
  readonly count = LIVE_SOURCES.length + SNAPSHOT_SOURCES.length;

  preview(id: string): Preview {
    return this.previews()[id] ?? EMPTY;
  }

  /** Places of a daily feed, once it is in. */
  layer(id: string): Layer | undefined {
    return this.maps()[id];
  }

  start(): void {
    clearTimeout(this.leaving);
    if (this.timer) return;
    this.began = Date.now();
    this.turn = 0;
    for (const source of LIVE_SOURCES) {
      if (!this.feeds.has(source.id)) this.adopt(new LiveFeed(source)).start();
    }
    for (const source of SNAPSHOT_SOURCES) void this.loadPreview(source);
    this.timer = setInterval(() => this.refresh(), REFRESH);
    setTimeout(() => this.refresh(), 1500);
  }

  /** Waits a moment, so that the page that opens next can take a running feed or start again. */
  stopSoon(): void {
    clearTimeout(this.leaving);
    this.leaving = setTimeout(() => this.stop(), 1500);
  }

  private stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const feed of this.feeds.values()) feed.stop();
    this.feeds.clear();
  }

  retry(id: string): void {
    this.set(id, EMPTY);
    const source = SNAPSHOT_SOURCES.find((s) => s.id === id);
    if (source) void this.loadPreview(source);
    else this.began = Date.now();
  }

  /** Gives away a running feed, so that opening its board does not start over. */
  take(id: string): LiveFeed | undefined {
    const feed = this.feeds.get(id);
    this.feeds.delete(id);
    return feed;
  }

  adopt(feed: LiveFeed): LiveFeed {
    feed.changed = () => undefined;
    this.feeds.set(feed.source.id, feed);
    return feed;
  }

  dataset(source: SnapshotSource): Promise<Dataset> {
    const known = this.datasets.get(source.id);
    if (known && Date.now() - known.at < FRESH) return known.data;
    const data = loadSnapshot(source);
    this.datasets.set(source.id, { at: Date.now(), data });
    data.catch(() => this.datasets.delete(source.id));
    return data;
  }

  private async loadPreview(source: SnapshotSource): Promise<void> {
    try {
      const ds = await this.dataset(source);
      const context = contextFor(ds, source.measures, source.preset);
      this.set(source.id, summarise(context));
      if (ds.sites) {
        const layer = placesOf(context, ds.sites);
        this.maps.update((all) => ({ ...all, [source.id]: layer }));
      }
    } catch {
      this.set(source.id, { ...EMPTY, state: 'failed' });
    }
  }

  private refresh(): void {
    if (!this.timer || document.hidden) return;
    const keepFinding = this.turn++ % FINDING_TURNS !== 0;
    for (const [id, feed] of this.feeds) {
      const old = this.preview(id);
      if (feed.usable && feed.state === 'live') {
        const context = contextFor(feed.snapshot(), feed.source.measures, feed.source.preset);
        const keep = keepFinding && old.state === 'ready' ? old.finding : undefined;
        this.set(id, { ...summarise(context, keep), rate: feed.rate() });
      } else if (old.state === 'loading' && Date.now() - this.began > GIVE_UP) {
        // It keeps trying in the background and shows up here if it succeeds.
        this.set(id, { ...EMPTY, state: 'failed' });
      }
    }
  }

  private set(id: string, preview: Preview): void {
    this.previews.update((all) => ({ ...all, [id]: preview }));
  }
}

export function summarise(ctx: Context, keep?: Insight | null): Preview {
  const m = ctx.measures[0];
  const rows = selectRows(ctx.ds, ctx.range);
  const value = valueOf(total(ctx.ds, rows, m), m);
  const before = ctx.previous
    ? valueOf(total(ctx.ds, selectRows(ctx.ds, ctx.previous), m), m)
    : null;
  const finding = keep === undefined ? (findInsights(ctx)[0] ?? null) : keep;
  const over = ctx.range ? buckets(ctx.ds, ctx.range).map((b) => ({ ...b })) : [];
  const line = series(ctx.ds, rows, m, over).get(0) ?? [];
  return {
    state: 'ready',
    label: m.label,
    value: formatValue(value, m.unit),
    change: describeChange(value, before, m),
    trend: line
      .filter((_, i) => !over[i].partial)
      .map((t) => valueOf(t, m))
      .filter((v): v is number => v !== null),
    finding,
    summary: headline(ctx, finding ? [finding] : []),
    rate: 0,
  };
}

export { findSource };

import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { titleFor } from './ask';
import { Context } from './compute';
import { defaultMeasures } from './dataset';
import { Change, describeChange, formatValue } from './format';
import { readInBackground } from './import';
import { findSource, LIVE_SOURCES, SNAPSHOT_SOURCES } from './feeds';
import { Hub } from './hub';
import { LiveFeed, LiveSource, LiveState } from './live';
import { findInsights, headline } from './insights';
import {
  ActionItem,
  Board,
  Dataset,
  Filter,
  Insight,
  Measure,
  Preset,
  Range,
  Widget,
  WidgetSpec,
} from './model';
import { liveStep, presetRange, previousRange, selectRows, total, valueOf } from './query';
import { sampleDataset, sampleMeasures } from './sample';
import { DEFAULT_SIZE, newId, starterBoard } from './starter';
import {
  deleteDataset,
  loadDataset,
  readAll,
  readJson,
  removeJson,
  saveDataset,
  writeJson,
} from './storage';

export const LIVE_PRESETS: typeof PRESETS = [
  { id: '1m', label: 'Last minute', short: '1 min' },
  { id: '5m', label: 'Last 5 minutes', short: '5 min' },
  { id: '15m', label: 'Last 15 minutes', short: '15 min' },
  { id: 'all', label: 'Everything received', short: 'All' },
];

/** Insights that reorder every few seconds cannot be read, so live ones refresh at this pace. */
const INSIGHT_PACE = 10_000;
const CONNECT_LIMIT = 30_000;

export const PRESETS: { id: Preset; label: string; short: string }[] = [
  { id: '7d', label: 'Last 7 days', short: '7 days' },
  { id: '4w', label: 'Last 4 weeks', short: '4 weeks' },
  { id: '13w', label: 'Last 13 weeks', short: '13 weeks' },
  { id: '52w', label: 'Last 52 weeks', short: '52 weeks' },
  { id: 'all', label: 'All dates', short: 'All' },
  { id: 'custom', label: 'Custom dates', short: 'Custom' },
];

/** What is remembered for each dataset. */
interface Workspace {
  boards: Board[];
  boardId: string;
  preset: Preset;
  custom: Range;
  filters: Filter[];
  measures: Measure[];
  actions: ActionItem[];
  dismissed: string[];
}

interface Settings {
  imported: { id: string; name: string; rows: number }[];
}

export interface Draft {
  spec: WidgetSpec;
  /** Set when an existing widget is being edited. */
  widgetId?: string;
  question?: string;
  understood?: boolean;
}

const SETTINGS = 'dd:settings';
const WORKSPACE = 'dd:workspace:';
const workspaceKey = (id: string) => WORKSPACE + id;

/** An action together with the data it belongs to. */
export interface Tracked {
  dataset: string;
  name: string;
  action: ActionItem;
}

export interface Progress {
  label: string;
  before: string;
  now: string | null;
  change: Change | null;
}

@Injectable({ providedIn: 'root' })
export class Store {
  private readonly hub = inject(Hub);
  readonly dataset = signal<Dataset | null>(null);
  readonly boards = signal<Board[]>([]);
  readonly boardId = signal('');
  readonly preset = signal<Preset>('13w');
  readonly custom = signal<Range>({ from: 0, to: 0 });
  readonly filters = signal<Filter[]>([]);
  readonly measures = signal<Measure[]>([]);
  readonly actions = signal<ActionItem[]>([]);
  readonly dismissed = signal<string[]>([]);

  readonly imported = signal<Settings['imported']>([]);

  readonly editing = signal(false);
  readonly busy = signal(false);
  /** The panel next to a board. */
  readonly panel = signal<'insights' | 'actions'>('insights');
  readonly panelOpen = signal(false);
  readonly toast = signal<{ text: string; undo?: () => void } | null>(null);

  /** Connection of the live dataset on screen, or null for a file. */
  readonly live = signal<{ state: LiveState; rate: number } | null>(null);
  readonly paused = signal(false);
  /** Name of the data being opened. */
  readonly connecting = signal('');
  /** Why the data could not be opened. */
  readonly failed = signal('');
  private opening = '';
  private arriving?: Filter;
  private feed?: LiveFeed;
  private feedTimer?: ReturnType<typeof setInterval>;
  private readonly insightTurn = signal(0);
  private readonly datasetId = computed(() => this.dataset()?.id);

  readonly board = computed(
    () => this.boards().find((b) => b.id === this.boardId()) ?? this.boards()[0],
  );

  readonly range = computed<Range | null>(() => {
    const ds = this.dataset();
    if (!ds?.dateField) return null;
    const preset = this.preset();
    if (preset === 'custom') return this.custom();
    return presetRange(ds, preset);
  });

  readonly context = computed<Context | null>(() => {
    const ds = this.dataset();
    if (!ds) return null;
    const range = this.range();
    return {
      ds,
      range,
      measures: this.measures(),
      previous: range && previousRange(ds, range),
      filters: this.filters(),
    };
  });

  private readonly allInsights = computed(() => {
    this.datasetId();
    this.preset();
    this.custom();
    this.filters();
    this.measures();
    this.insightTurn();
    const context = untracked(this.dataset)?.live ? untracked(this.context) : this.context();
    return context ? findInsights(context) : [];
  });
  readonly insights = computed(() =>
    this.allInsights().filter((i) => !this.dismissed().includes(i.id)),
  );
  readonly dismissedCount = computed(() => this.allInsights().length - this.insights().length);
  readonly headline = computed(() => {
    const context = this.context();
    return context ? headline(context, this.insights()) : '';
  });
  /** Where the data on screen comes from, when it is a public feed. */
  readonly credit = computed(() => findSource(this.datasetId())?.credit);
  readonly openActions = computed(() => this.actions().filter((a) => a.status !== 'done').length);

  /** What is stored for every dataset. The one on screen is newer in the signals above. */
  private readonly stored = signal(readAll<Pick<Workspace, 'actions' | 'measures'>>(WORKSPACE));
  readonly allActions = computed<Tracked[]>(() => {
    const here = this.datasetId();
    const all = {
      ...this.stored(),
      ...(here ? { [here]: { actions: this.actions(), measures: this.measures() } } : {}),
    };
    return Object.entries(all).flatMap(([dataset, w]) =>
      (w.actions ?? []).map((action) => ({ dataset, name: this.nameOf(dataset), action })),
    );
  });
  readonly allOpen = computed(
    () => this.allActions().filter((t) => t.action.status !== 'done').length,
  );

  constructor() {
    const settings = readJson<Settings>(SETTINGS);
    this.imported.set(settings?.imported ?? []);
    effect(() => {
      const settings: Settings = {
        imported: this.imported(),
      };
      writeJson(SETTINGS, settings);
    });
    effect(() => {
      const workspace: Workspace = {
        boards: this.boards(),
        boardId: this.boardId(),
        preset: this.preset(),
        custom: this.custom(),
        filters: this.filters(),
        measures: this.measures(),
        actions: this.actions(),
        dismissed: this.dismissed(),
      };
      const ds = untracked(this.dataset);
      if (ds) writeJson(workspaceKey(ds.id), workspace);
    });
  }

  // ---- Data ----

  /** Shows a dataset, or leaves the reason in `failed`. */
  async openDataset(id: string): Promise<void> {
    this.opening = id;
    this.failed.set('');
    const source = LIVE_SOURCES.find((s) => s.id === id);
    if (source) return this.goLive(source);
    this.stopLive();
    // Just imported. It may not be in storage, if the browser refused to store it.
    if (this.dataset()?.id === id && !findSource(id)) return;
    if (id === 'sample') return this.show(sampleDataset());

    const daily = SNAPSHOT_SOURCES.find((s) => s.id === id);
    this.connecting.set(this.nameOf(id));
    const ds = await (daily ? this.hub.dataset(daily) : loadDataset(id)).catch(() => undefined);
    // Something else was opened in the meantime.
    if (this.opening !== id) return;
    this.connecting.set('');
    if (ds) this.show(ds);
    else
      this.failed.set(
        daily
          ? `${daily.credit.text} did not answer. Try again in a moment.`
          : 'This data is not stored in this browser. Import the file again to get its board back.',
      );
  }

  /** The next board to open starts with only this shown. */
  arriveWith(filter: Filter): void {
    this.arriving = filter;
  }

  /** Lets go of the board. An open stream keeps running for a moment, as the overview wants it too. */
  leave(): void {
    const feed = this.feed;
    this.opening = '';
    this.feed = undefined;
    this.stopLive();
    if (feed) this.hub.adopt(feed);
    this.hub.stopSoon();
    this.editing.set(false);
  }

  nameOf(id: string): string {
    return (
      findSource(id)?.name ??
      (id === 'sample' ? 'Sample shop' : this.imported().find((d) => d.id === id)?.name) ??
      'Your data'
    );
  }

  /** The board on screen stays until the first live data is in. */
  private goLive(source: LiveSource): void {
    if (this.feed?.source === source) return;
    this.stopLive();
    const running = this.hub.take(source.id);
    this.connecting.set(source.name);
    const began = Date.now();
    let shown = 0;
    let insightsAt = 0;
    const update = () => {
      if (feed !== this.feed) return;
      const opened = this.connecting() === '';
      if (!opened && feed.state === 'live' && feed.usable) {
        this.show(feed.snapshot(), true);
        this.connecting.set('');
        shown = feed.through;
        insightsAt = Date.now();
      } else if (!opened && Date.now() - began > CONNECT_LIMIT) {
        this.stopLive();
        this.failed.set(
          `Could not reach the feed for ${source.name}. Check your connection and try again.`,
        );
        return;
      }
      if (this.connecting()) return;
      this.live.set({ state: feed.state, rate: feed.state === 'live' ? feed.rate() : 0 });
      if (!feed.usable) return;
      const range = this.range();
      const step = range ? liveStep(range.to - range.from + 1) : 1;
      if (this.paused() || Math.floor((feed.through + 1) / step) === Math.floor((shown + 1) / step))
        return;
      shown = feed.through;
      this.dataset.set(feed.snapshot());
      if (Date.now() - insightsAt >= INSIGHT_PACE) {
        insightsAt = Date.now();
        this.insightTurn.update((n) => n + 1);
      }
    };
    const feed = running ?? new LiveFeed(source);
    feed.changed = () => update();
    this.feed = feed;
    this.feedTimer = setInterval(update, 1000);
    if (running) update();
    else feed.start();
  }

  private stopLive(): void {
    clearInterval(this.feedTimer);
    this.feed?.stop();
    this.feed = undefined;
    this.live.set(null);
    this.paused.set(false);
    this.connecting.set('');
  }

  /** Gives the id to open, or a message when the file could not be used. */
  async importFile(file: File): Promise<{ id: string } | { error: string }> {
    this.busy.set(true);
    try {
      const ds = await readInBackground(file);
      const known = this.imported().some((d) => d.id === ds.id);
      const stored = await saveDataset(ds).then(
        () => true,
        () => false,
      );
      this.imported.update((list) => [
        ...list.filter((d) => d.id !== ds.id),
        ...(stored ? [{ id: ds.id, name: ds.name, rows: ds.rowCount }] : []),
      ]);
      this.show(ds);
      this.notify(
        !stored
          ? 'Loaded, but this browser could not store the file. You will need to import it again next time.'
          : known
            ? 'Data refreshed. Your boards and actions are still here.'
            : `Loaded ${ds.rowCount.toLocaleString('en-US')} rows and drafted a board.`,
      );
      return { id: ds.id };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'That file could not be read.' };
    } finally {
      this.busy.set(false);
    }
  }

  async removeDataset(id: string): Promise<void> {
    await deleteDataset(id).catch(() => undefined);
    this.imported.update((list) => list.filter((d) => d.id !== id));
    if (this.dataset()?.id === id) this.dataset.set(null);
    this.stored.update(({ [id]: _, ...rest }) => rest);
    removeJson(workspaceKey(id));
  }

  private show(ds: Dataset, live = false): void {
    if (!live) this.stopLive();
    const old = this.dataset();
    // An undo from another board would change this one.
    if (old?.id !== ds.id && this.toast()?.undo) this.toast.set(null);
    if (old) {
      const work = { actions: this.actions(), measures: this.measures() };
      this.stored.update((all) => ({ ...all, [old.id]: work }));
    }
    const source = findSource(ds.id);
    const saved = readJson<Workspace>(workspaceKey(ds.id));
    const measures = saved?.measures?.length
      ? saved.measures
      : source
        ? source.measures
        : ds.id === 'sample'
          ? sampleMeasures(ds)
          : defaultMeasures(ds);
    const boards = saved?.boards?.length
      ? saved.boards
      : [starterBoard(ds, measures, source?.charts)];
    this.dataset.set(ds);
    this.measures.set(measures);
    this.boards.set(boards);
    this.boardId.set(saved?.boardId ?? boards[0].id);
    this.preset.set(saved?.preset ?? source?.preset ?? this.fittingPreset(ds));
    this.custom.set(saved?.custom ?? { from: ds.minDay, to: ds.maxDay });
    this.filters.set(saved?.filters ?? []);
    this.actions.set(saved?.actions ?? []);
    this.dismissed.set(saved?.dismissed ?? []);
    this.editing.set(false);
    this.failed.set('');
    const only = this.arriving;
    this.arriving = undefined;
    if (only && ds.categories[only.field]?.dict.includes(only.values[0])) {
      const before = this.filters();
      this.filters.set([only]);
      this.notify(`Showing only ${only.values[0]}.`, () => this.filters.set(before));
    }
  }

  /** The longest period that still leaves an earlier one to compare with. */
  private fittingPreset(ds: Dataset): Preset {
    const days = ds.maxDay - ds.minDay + 1;
    return days >= 182 ? '13w' : days >= 56 ? '4w' : days >= 14 ? '7d' : 'all';
  }

  // ---- Filters ----

  toggleFilter(field: string, value: string): void {
    this.filters.update((list) => {
      const current = list.find((f) => f.field === field);
      if (!current) return [...list, { field, values: [value] }];
      const values = current.values.includes(value)
        ? current.values.filter((v) => v !== value)
        : [...current.values, value];
      return values.length
        ? list.map((f) => (f === current ? { field, values } : f))
        : list.filter((f) => f !== current);
    });
  }

  setFilter(field: string, values: string[]): void {
    this.filters.update((list) => {
      if (!values.length) return list.filter((f) => f.field !== field);
      if (!list.some((f) => f.field === field)) return [...list, { field, values }];
      return list.map((f) => (f.field === field ? { field, values } : f));
    });
  }

  // ---- Boards and widgets ----

  addBoard(): void {
    const board: Board = { id: newId(), name: `Board ${this.boards().length + 1}`, widgets: [] };
    this.boards.update((b) => [...b, board]);
    this.boardId.set(board.id);
    this.editing.set(true);
  }

  renameBoard(name: string): void {
    if (name.trim()) this.changeBoard((b) => ({ ...b, name: name.trim() }));
  }

  deleteBoard(): void {
    const before = this.boards();
    const board = this.board();
    if (before.length < 2) return;
    this.boards.set(before.filter((b) => b !== board));
    this.boardId.set(this.boards()[0].id);
    this.notify(`Deleted ${board.name}.`, () => {
      this.boards.set(before);
      this.boardId.set(board.id);
    });
  }

  resetBoard(): void {
    const before = this.board();
    const fresh = starterBoard(
      this.dataset()!,
      this.measures(),
      findSource(this.datasetId())?.charts,
    );
    this.changeBoard((b) => ({ ...b, widgets: fresh.widgets }));
    this.notify('Board replaced with the suggested charts.', () =>
      this.boards.update((list) => list.map((b) => (b.id === before.id ? before : b))),
    );
  }

  saveDraft(spec: WidgetSpec, widgetId?: string): string {
    const title = spec.title.trim() || titleFor(spec, this.dataset()!, this.measures());
    if (widgetId) {
      this.changeBoard((b) => ({
        ...b,
        widgets: b.widgets.map((w) => (w.id === widgetId ? { ...w, ...spec, title } : w)),
      }));
      return widgetId;
    }
    this.changeBoard((b) => ({
      ...b,
      widgets: [...b.widgets, this.place({ ...spec, title }, b.widgets)],
    }));
    const id = this.board().widgets.at(-1)!.id;
    this.notify(`Added to ${this.board().name}.`, () =>
      this.boards.update((list) =>
        list.map((b) => ({ ...b, widgets: b.widgets.filter((w) => w.id !== id) })),
      ),
    );
    return id;
  }

  duplicate(widget: Widget): void {
    this.changeBoard((b) => ({
      ...b,
      widgets: [
        ...b.widgets,
        { ...this.place(widget, b.widgets), cols: widget.cols, rows: widget.rows, x: 0 },
      ],
    }));
  }

  removeWidget(widget: Widget): void {
    const id = this.board().id;
    this.changeBoard((b) => ({ ...b, widgets: b.widgets.filter((w) => w.id !== widget.id) }));
    this.notify(`Removed ${widget.title}.`, () =>
      this.boards.update((list) =>
        list.map((b) => (b.id === id ? { ...b, widgets: [...b.widgets, widget] } : b)),
      ),
    );
  }

  /**
   * The grid has already written the new place into the stored widget when it calls this, so there is
   * no old place to compare with. Always make a new object: that is what gets the layout saved.
   */
  moveWidget(id: string, place: Pick<Widget, 'x' | 'y' | 'cols' | 'rows'>): void {
    const { x, y, cols, rows } = place;
    this.changeBoard((b) => ({
      ...b,
      widgets: b.widgets.map((item) => (item.id === id ? { ...item, x, y, cols, rows } : item)),
    }));
  }

  private place(spec: WidgetSpec, others: Widget[]): Widget {
    const size = DEFAULT_SIZE[spec.type];
    const free = (x: number, y: number) =>
      others.every(
        (w) =>
          x >= w.x + w.cols || w.x >= x + size.cols || y >= w.y + w.rows || w.y >= y + size.rows,
      );
    for (let y = 0; ; y++) {
      for (let x = 0; x + size.cols <= 12; x++)
        if (free(x, y)) return { ...spec, ...size, id: newId(), x, y };
    }
  }

  private changeBoard(change: (b: Board) => Board): void {
    const id = this.board().id;
    this.boards.update((list) => list.map((b) => (b.id === id ? change(b) : b)));
  }

  // ---- Measures ----

  changeMeasure(id: string, change: Partial<Measure>): void {
    this.measures.update((list) => list.map((m) => (m.id === id ? { ...m, ...change } : m)));
  }

  /** The first measure leads the headline and the insights. */
  makeMain(id: string): void {
    this.measures.update((list) => {
      const main = list.find((m) => m.id === id)!;
      return [{ ...main, hidden: false }, ...list.filter((m) => m !== main)];
    });
  }

  addRatio(label: string, field: string, per: string, percent: boolean): void {
    const unit = percent ? '%' : (this.dataset()?.fields.find((f) => f.name === field)?.unit ?? '');
    this.measures.update((list) => [
      ...list,
      {
        id: `ratio-${newId()}`,
        label,
        kind: 'ratio',
        field,
        per,
        unit: unit === '%' && !percent ? '' : unit,
        better: 'up',
      },
    ]);
  }

  removeMeasure(id: string): void {
    this.measures.update((list) => list.filter((m) => m.id !== id));
  }

  // ---- Insights and actions ----

  dismiss(insight: Insight): void {
    this.dismissed.update((list) => [...list, insight.id]);
    this.notify('Insight hidden.', () =>
      this.dismissed.update((list) => list.filter((id) => id !== insight.id)),
    );
  }

  isTracked(insight: Insight): boolean {
    return this.actions().some((a) => a.insightId === insight.id && a.status !== 'done');
  }

  track(insight: Insight): void {
    const context = this.context()!;
    const measure = context.measures.find((m) => m.id === insight.evidence?.measure);
    const filters = [
      ...context.filters.filter((f) => !insight.focus?.some((x) => x.field === f.field)),
      ...(insight.focus ?? []),
    ];
    const range = context.range;
    const measurable = measure && range && ['change', 'hidden', 'outlier'].includes(insight.kind);
    const value = measurable
      ? valueOf(total(context.ds, selectRows(context.ds, range, filters), measure), measure)
      : null;
    this.addAction(insight.action, insight.why, {
      insightId: insight.id,
      baseline:
        measurable && value !== null
          ? {
              measure: measure.id,
              filters,
              value,
              days: range.to - range.from + 1,
              through: range.to,
            }
          : undefined,
    });
    this.notify('Added to your actions.');
  }

  addAction(title: string, why = '', extra: Partial<ActionItem> = {}): void {
    const action: ActionItem = {
      id: newId(),
      title,
      why,
      status: 'todo',
      owner: '',
      due: '',
      created: new Date().toISOString(),
      ...extra,
    };
    this.actions.update((list) => [action, ...list]);
  }

  changeAction(id: string, change: Partial<ActionItem>): void {
    this.actions.update((list) => list.map((a) => (a.id === id ? { ...a, ...change } : a)));
  }

  removeAction(action: ActionItem): void {
    const before = this.actions();
    this.actions.set(before.filter((a) => a.id !== action.id));
    this.notify('Action deleted.', () => this.actions.set(before));
  }

  /** Changes an action of any dataset, also of one that is not open. */
  changeTracked({ dataset, action }: Tracked, change: Partial<ActionItem>): void {
    if (this.dataset()?.id === dataset) return this.changeAction(action.id, change);
    this.rewrite(dataset, (list) =>
      list.map((a) => (a.id === action.id ? { ...a, ...change } : a)),
    );
  }

  removeTracked({ dataset, action }: Tracked): void {
    if (this.dataset()?.id === dataset) return this.removeAction(action);
    this.rewrite(dataset, (list) => list.filter((a) => a.id !== action.id));
    this.notify('Action deleted.', () => {
      if (this.dataset()?.id === dataset) this.actions.update((list) => [action, ...list]);
      else this.rewrite(dataset, (list) => [action, ...list]);
    });
  }

  private rewrite(dataset: string, change: (list: ActionItem[]) => ActionItem[]): void {
    const saved = readJson<Workspace>(workspaceKey(dataset));
    if (!saved) return;
    const actions = change(saved.actions ?? []);
    writeJson(workspaceKey(dataset), { ...saved, actions });
    this.stored.update((all) => ({ ...all, [dataset]: { actions, measures: saved.measures } }));
  }

  progressOf({ dataset, action }: Tracked): Progress | null {
    if (this.dataset()?.id === dataset) return this.progress(action);
    const base = action.baseline;
    const measure = this.stored()[dataset]?.measures?.find((m) => m.id === base?.measure);
    if (!base || !measure) return null;
    return {
      label: [measure.label, ...base.filters.flatMap((f) => f.values)].join(', '),
      before: formatValue(base.value, measure.unit),
      now: null,
      change: null,
    };
  }

  /** The number an action is about: when it was added, and in the latest data. */
  progress(action: ActionItem): Progress | null {
    const base = action.baseline;
    const ds = this.dataset();
    const measure = this.measures().find((m) => m.id === base?.measure);
    if (!base || !ds || !measure) return null;
    const label = [measure.label, ...base.filters.flatMap((f) => f.values)].join(', ');
    const before = formatValue(base.value, measure.unit);
    if (ds.maxDay <= base.through) return { label, before, now: null, change: null };
    const range = { from: ds.maxDay - base.days + 1, to: ds.maxDay };
    const now = valueOf(total(ds, selectRows(ds, range, base.filters), measure), measure);
    return {
      label,
      before,
      now: formatValue(now, measure.unit),
      change: describeChange(now, base.value, measure),
    };
  }

  // ---- Messages ----

  notify(text: string, undo?: () => void): void {
    this.toast.set({ text, undo });
  }

  undo(): void {
    this.toast()?.undo?.();
    this.toast.set(null);
  }
}

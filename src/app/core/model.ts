/** Days since 1970-01-01, UTC. In a live dataset, seconds instead. */
export type Day = number;

export type FieldType = 'date' | 'number' | 'category' | 'text';

export interface Field {
  name: string;
  label: string;
  type: FieldType;
  /** '$', '€', '%' … or ''. A '%' value is stored as a fraction. */
  unit: string;
  missing: number;
  /** Number fields this category was made from, as with "over $10K" from an amount. */
  bandOf?: string[];
}

export interface CategoryColumn {
  /** Position in `dict` for every row, or -1 when the cell is empty. */
  codes: number[];
  /** Distinct values, most frequent first. */
  dict: string[];
}

export interface Dataset {
  id: string;
  name: string;
  rowCount: number;
  fields: Field[];
  /** Number and date columns. Empty cells are NaN. */
  numbers: Record<string, number[]>;
  categories: Record<string, CategoryColumn>;
  /** Set when events stream in. Time then counts seconds, not days. */
  live?: boolean;
  dateField: string | null;
  minDay: Day;
  maxDay: Day;
  /** Where on earth it happened, for data that has places. */
  sites?: Site[];
}

export interface Site {
  name: string;
  lat: number;
  lon: number;
  /** Shows only this place on the board. */
  filter: Filter;
  /** Set for single events. For cities the number comes from the rows. */
  size?: number;
  day?: Day;
}

export type Better = 'up' | 'down' | 'neutral';

/** Something that can be measured. Every kind reduces to a numerator and an optional denominator. */
export interface Measure {
  id: string;
  label: string;
  kind: 'sum' | 'avg' | 'count' | 'ratio';
  /** Field summed or averaged, or the top of a ratio. */
  field?: string;
  /** Bottom of a ratio. */
  per?: string;
  unit: string;
  better: Better;
  hidden?: boolean;
}

export interface Filter {
  field: string;
  values: string[];
}

export interface Range {
  from: Day;
  to: Day;
}

export type Preset = '7d' | '4w' | '13w' | '52w' | 'all' | 'custom' | '1m' | '5m' | '15m';

export type WidgetType =
  'kpi' | 'line' | 'bar' | 'stacked' | 'heatmap' | 'drivers' | 'table' | 'note';

export interface WidgetSpec {
  type: WidgetType;
  title: string;
  measure: string;
  /** Category field: rows of a bar, table, driver or heatmap chart. */
  by?: string;
  /** Second category field: lines, stack parts or heatmap columns. */
  split?: string;
  filters?: Filter[];
  text?: string;
}

/** A chart on a feed's first board. */
export type ChartPlan = Pick<WidgetSpec, 'type' | 'measure' | 'by' | 'split'>;

export interface Widget extends WidgetSpec {
  id: string;
  x: number;
  y: number;
  cols: number;
  rows: number;
}

export interface Board {
  id: string;
  name: string;
  widgets: Widget[];
}

export type Tone = 'bad' | 'good' | 'info';

export interface Insight {
  id: string;
  kind: 'change' | 'hidden' | 'outlier' | 'anomaly' | 'concentration' | 'quality';
  tone: Tone;
  score: number;
  title: string;
  detail: string;
  action: string;
  why: string;
  evidence?: WidgetSpec;
  /** The part of the data this is about. Tracked actions measure progress there. */
  focus?: Filter[];
}

export type ActionStatus = 'todo' | 'doing' | 'done';

export interface ActionItem {
  id: string;
  title: string;
  why: string;
  status: ActionStatus;
  owner: string;
  due: string;
  created: string;
  insightId?: string;
  /** What the number was when the action was added, so progress can be read off later data. */
  baseline?: {
    measure: string;
    filters: Filter[];
    value: number;
    days: number;
    through: Day;
  };
}

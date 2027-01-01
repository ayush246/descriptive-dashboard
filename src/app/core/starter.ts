import { Board, ChartPlan, Dataset, Measure, Widget, WidgetSpec } from './model';
import { titleFor } from './ask';
import { dimensions, hasDenominator } from './query';

export const newId = (): string => Math.random().toString(36).slice(2, 10);

export const DEFAULT_SIZE: Record<WidgetSpec['type'], { cols: number; rows: number }> = {
  kpi: { cols: 3, rows: 2 },
  line: { cols: 6, rows: 4 },
  stacked: { cols: 6, rows: 4 },
  bar: { cols: 6, rows: 4 },
  heatmap: { cols: 6, rows: 4 },
  drivers: { cols: 6, rows: 4 },
  table: { cols: 6, rows: 4 },
  note: { cols: 3, rows: 2 },
};

/** Drafts a first board from whatever columns the data has. */
export function starterBoard(ds: Dataset, measures: Measure[], charts?: ChartPlan[]): Board {
  const visible = measures.filter((m) => !m.hidden);
  const [main, second] = visible;
  const dims = dimensions(ds);
  const widgets: Widget[] = [];
  let x = 0;
  let y = 0;
  let height = 0;
  const add = (spec: Omit<WidgetSpec, 'title'>, cols: number, rows: number) => {
    if (x + cols > 12) {
      x = 0;
      y += height;
      height = 0;
    }
    widgets.push({
      ...spec,
      title: titleFor({ ...spec, title: '' }, ds, measures),
      id: newId(),
      x,
      y,
      cols,
      rows,
    });
    x += cols;
    height = Math.max(height, rows);
  };
  const tiles = visible.slice(0, 4);
  tiles.forEach((m) => add({ type: 'kpi', measure: m.id }, 12 / tiles.length, 2));
  if (!main) return { id: newId(), name: 'Overview', widgets };
  if (charts) {
    // Rows of two, with the wider chart first on the left, then on the right, then both the same.
    const widths = [7, 5, 5, 7, 6, 6];
    charts.forEach((c, i) => add(c, widths[i % widths.length], 4));
    return { id: newId(), name: 'Overview', widgets };
  }
  if (ds.dateField) {
    add({ type: 'line', measure: main.id }, dims.length ? 7 : 12, 4);
    if (dims[0]) add({ type: 'drivers', measure: main.id, by: dims[0] }, 5, 4);
    if (dims[1])
      add(
        { type: hasDenominator(main) ? 'line' : 'stacked', measure: main.id, split: dims[1] },
        7,
        4,
      );
  }
  if (ds.dateField) {
    if (dims[0])
      add(
        {
          type: 'bar',
          measure: second && second.kind !== 'count' ? second.id : main.id,
          by: dims[1] ?? dims[0],
        },
        dims[1] ? 5 : 6,
        4,
      );
  } else {
    dims.slice(0, 3).forEach((by) => add({ type: 'bar', measure: main.id, by }, 6, 4));
  }
  if (dims.length > 1)
    add({ type: 'heatmap', measure: main.id, by: dims[1], split: dims[0] }, 6, 4);
  if (dims[0]) add({ type: 'table', measure: main.id, by: dims[2] ?? dims[0] }, 6, 4);
  return { id: newId(), name: 'Overview', widgets };
}

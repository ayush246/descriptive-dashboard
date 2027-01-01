import type { Chart, ChartConfiguration, ChartDataset, Plugin } from 'chart.js';
import { Result } from '../core/compute';
import { describeChange, formatValue } from '../core/format';
import { hasDenominator } from '../core/query';
import { PALETTE, seriesColour } from './palette';
import { Tip, showTip } from './tooltip';

/** Spelled out, because text is measured on a canvas, where "inherit" means nothing. */
export const FONT = "'IBM Plex Sans Variable', system-ui, 'Segoe UI', sans-serif";

const shorten = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function mix(ramp: string[], share: number): string {
  const at = Math.min(Math.max(share, 0), 1) * (ramp.length - 1);
  const i = Math.min(Math.floor(at), ramp.length - 2);
  const part = (hex: string, n: number) => parseInt(hex.slice(1 + n * 2, 3 + n * 2), 16);
  const rgb = [0, 1, 2].map((n) =>
    Math.round(part(ramp[i], n) + (part(ramp[i + 1], n) - part(ramp[i], n)) * (at - i)),
  );
  return `rgb(${rgb.join(' ')})`;
}

const numbers = (values: (number | null)[]): number[] =>
  values.filter((v): v is number => v !== null);

/** A label on the plot, with a rim in the colour of the card so that lines do not run through it. */
function write(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  ink: string,
  rim: string,
): void {
  ctx.font = `600 12px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = rim;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

const dot = (ctx: CanvasRenderingContext2D, x: number, y: number, fill: string, rim: string) => {
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fillStyle = rim;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
};

/** Marks the moment under the pointer. Other time charts on the board show the same moment. */
const crosshair = (colour: string, band: boolean): Plugin => ({
  id: 'crosshair',
  beforeDatasetsDraw(chart: Chart & { moment?: number | null }) {
    const index = chart.getActiveElements()[0]?.index ?? chart.moment;
    if (index === undefined || index === null) return;
    const { ctx, chartArea: area, scales } = chart;
    const x = scales['x'].getPixelForValue(index);
    ctx.save();
    if (band) {
      const step = area.width / (chart.data.labels?.length || 1);
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = colour;
      ctx.fillRect(x - step / 2, area.top, step, area.height);
    } else {
      ctx.fillStyle = colour;
      ctx.fillRect(Math.round(x), area.top, 1, area.height);
    }
    ctx.restore();
  },
});

export function draw(result: Result, width: number): ChartConfiguration {
  const p = PALETTE;
  const unit = result.measure?.unit ?? '';
  const format = (v: number | null) => formatValue(v, unit);
  const full = (v: number | null) => formatValue(v, unit, false);
  const font = { family: FONT, size: 12 };
  const nameLength = width < 420 ? 14 : 22;

  let tip: (index: number) => Tip;
  const finish = (config: ChartConfiguration): ChartConfiguration => ({
    ...config,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 650, easing: 'easeOutQuart' },
      font,
      layout: { padding: { top: 6, right: 6 } },
      ...config.options,
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: false,
          external: ({ chart, tooltip }) => showTip(chart, tooltip as never, tip),
        },
      },
    },
  });

  if (result.form === 'line' || result.form === 'stacked') {
    const bars = result.form === 'stacked';
    const before = bars ? undefined : result.before;
    const all = [...result.series.flatMap((s) => numbers(s.values)), ...numbers(before ?? [])];
    const low = Math.min(...all);
    const high = Math.max(...all);
    // An average that hardly moves next to its size would be a flat line on an axis from zero.
    const zoomed =
      !bars &&
      !!result.measure &&
      hasDenominator(result.measure) &&
      low > 0 &&
      (high - low) / high < 0.35;
    tip = (i) => {
      const rows = result.series.map((s) => ({
        colour: seriesColour(s.slot),
        value: full(s.values[i]),
        name: s.name,
      }));
      if (bars) {
        rows.reverse();
        const sum = result.series.reduce((t, s) => t + (s.values[i] ?? 0), 0);
        return {
          title: result.categories[i],
          rows: [...rows, { value: full(sum), name: 'in all' }],
        };
      }
      if (before) rows.push({ colour: p.axis, value: full(before[i]), name: 'period before' });
      return { title: result.categories[i], rows };
    };
    // The segment on top of each column is the one with round corners.
    const highest = result.categories.map((_, i) =>
      result.series.reduce((top, s, at) => ((s.values[i] ?? 0) > 0 ? at : top), -1),
    );
    const datasets = result.series.map((s, at): ChartDataset => {
      const colour = seriesColour(s.slot);
      if (bars)
        return {
          type: 'bar',
          label: s.name,
          data: s.values,
          backgroundColor: colour,
          // Half of the 2px gap on each side of a segment.
          borderColor: p.surface,
          borderWidth: 1,
          borderSkipped: false,
          borderRadius: highest.map((top) =>
            top === at ? { topLeft: 6, topRight: 6 } : 0,
          ) as never,
          maxBarThickness: 24,
          categoryPercentage: 0.8,
          barPercentage: 1,
        };
      const alone = (i: number) =>
        (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null;
      return {
        type: 'line',
        label: s.name,
        data: s.values,
        borderColor: colour,
        borderWidth: 2.5,
        // Goes through every value and never beyond one.
        cubicInterpolationMode: 'monotone',
        borderCapStyle: 'round',
        borderJoinStyle: 'round',
        // A point between two gaps has no line to show it.
        pointRadius: s.values.map((_, i) => (alone(i) ? 4 : 0)),
        pointHoverRadius: 5,
        pointBackgroundColor: colour,
        pointHoverBackgroundColor: colour,
        pointHoverBorderColor: p.surface,
        pointHoverBorderWidth: 2,
        fill: result.series.length === 1 && !zoomed ? 'origin' : false,
        backgroundColor: ({ chart: { ctx, chartArea: area } }: { chart: Chart }) => {
          if (!area) return 'transparent';
          const fade = ctx.createLinearGradient(0, area.top, 0, area.bottom);
          fade.addColorStop(0, `${colour}52`);
          fade.addColorStop(1, `${colour}05`);
          return fade;
        },
      };
    });
    if (before)
      datasets.push({
        type: 'line',
        label: 'Period before',
        data: before,
        borderColor: p.axis,
        borderWidth: 1.5,
        cubicInterpolationMode: 'monotone',
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBackgroundColor: p.axis,
        pointHoverBorderColor: p.surface,
        fill: false,
      });
    // The newest value of every line, and the highest one where there is only one line.
    const ends = result.series.map((s) =>
      s.values.reduce<number>((at, v, i) => (v === null ? at : i), -1),
    );
    const only = !bars && result.series.length === 1 ? result.series[0].values : undefined;
    const peak = only ? only.indexOf(Math.max(...numbers(only))) : -1;
    const mark = (chart: Chart) => {
      const { ctx, chartArea: area } = chart;
      ctx.save();
      const spot = (set: number, i: number) => chart.getDatasetMeta(set).data[i];
      ends.forEach((i, set) => {
        const at = i < 0 ? undefined : spot(set, i);
        if (at) dot(ctx, at.x, at.y, String(chart.data.datasets[set].borderColor), p.surface);
      });
      const last = spot(0, ends[0]);
      if (only && last) {
        ctx.textAlign = 'right';
        write(ctx, format(only[ends[0]]), last.x + 5, last.y - 15, p.ink, p.surface);
        const top = spot(0, peak);
        if (top && last.x - top.x > 90) {
          dot(ctx, top.x, top.y, String(chart.data.datasets[0].borderColor), p.surface);
          ctx.textAlign = top.x - area.left < 30 ? 'left' : 'center';
          write(ctx, format(only[peak]), top.x, top.y - 15, p.ink, p.surface);
        }
      }
      ctx.restore();
    };
    return finish({
      type: bars ? 'bar' : 'line',
      data: { labels: result.categories, datasets },
      options: {
        interaction: { mode: 'index', intersect: false },
        // Room for the value above the highest point.
        layout: { padding: { top: only ? 22 : 8, right: 8 } },
        scales: {
          x: {
            stacked: bars,
            grid: { display: false },
            border: { color: p.grid },
            ticks: { color: p.muted, font, maxRotation: 0, autoSkipPadding: 24, padding: 6 },
          },
          y: {
            stacked: bars,
            beginAtZero: !zoomed,
            grid: { color: p.grid, drawTicks: false },
            border: { display: false },
            ticks: {
              color: p.muted,
              font,
              maxTicksLimit: 4,
              padding: 8,
              callback: (v) => format(Number(v)),
            },
          },
        },
      },
      plugins: [{ ...crosshair(p.axis, bars), ...(bars ? {} : { afterDatasetsDraw: mark }) }],
    });
  }

  if (result.form === 'heatmap') {
    const cells = result.series
      .flatMap((row, y) => row.values.map((v, x) => ({ v: v!, x, y })))
      .filter((c) => c.v !== null);
    const values = cells.map((c) => c.v);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const share = (v: number) => (max > min ? (v - min) / (max - min) : 0);
    const roomy = width / result.categories.length > 78;
    const across = result.categories.length;
    const down = result.series.length;
    tip = (i) => {
      const c = cells[i];
      return {
        title: `${result.series[c.y].name}, ${result.categories[c.x]}`,
        rows: [{ value: full(c.v), name: result.measure?.label ?? '' }],
      };
    };
    const side = (names: string[], autoSkip: boolean, position: 'top' | 'left') => ({
      position,
      type: 'category' as const,
      offset: true,
      // Positions, not names: two names could be the same.
      labels: names.map((_, i) => String(i)),
      grid: { display: false },
      border: { display: false },
      ticks: {
        color: position === 'top' ? p.muted : p.ink,
        font,
        maxRotation: 0,
        autoSkip,
        autoSkipPadding: 8,
        callback: (_: unknown, i: number) => shorten(names[i], nameLength),
      },
    });
    const dataset = {
      data: cells.map((c) => ({ x: String(c.x), y: String(c.y), v: c.v })),
      backgroundColor: cells.map((c) => mix(p.ramp, share(c.v))),
      hoverBackgroundColor: cells.map((c) => mix(p.ramp, share(c.v))),
      hoverBorderColor: p.ink,
      hoverBorderWidth: 2,
      borderRadius: 6,
      width: ({ chart }: { chart: Chart }) =>
        Math.max(1, (chart.chartArea?.width ?? 0) / across - 3),
      height: ({ chart }: { chart: Chart }) =>
        Math.max(1, (chart.chartArea?.height ?? 0) / down - 3),
    };
    return finish({
      type: 'matrix',
      data: { datasets: [dataset] },
      options: {
        interaction: { mode: 'nearest', intersect: true },
        scales: {
          // At the top, like the heads of a table.
          x: side(result.categories, true, 'top'),
          y: side(
            result.series.map((s) => s.name),
            false,
            'left',
          ),
        },
      },
      plugins: [
        {
          id: 'cells',
          // Combinations that are not in the data keep a pale place, so the grid stays whole.
          beforeDatasetsDraw({ ctx, scales, chartArea: area }: Chart) {
            const [w, h] = [area.width / across - 3, area.height / down - 3];
            ctx.save();
            ctx.fillStyle = p.track;
            result.series.forEach((row, y) =>
              row.values.forEach((v, x) => {
                if (v !== null || w < 1 || h < 1) return;
                const [cx, cy] = [scales['x'].getPixelForValue(x), scales['y'].getPixelForValue(y)];
                ctx.beginPath();
                ctx.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(6, w / 2, h / 2));
                ctx.fill();
              }),
            );
            ctx.restore();
          },
          afterDatasetsDraw({ ctx, scales }: Chart) {
            if (!roomy) return;
            ctx.save();
            ctx.font = `500 12px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            for (const c of cells) {
              // Dark ink on the light half of the ramp, white on the other.
              ctx.fillStyle = share(c.v) > 0.42 ? '#ffffff' : '#0b0b0b';
              ctx.fillText(
                format(c.v),
                scales['x'].getPixelForValue(c.x),
                scales['y'].getPixelForValue(c.y),
              );
            }
            ctx.restore();
          },
        },
      ],
    } as unknown as ChartConfiguration);
  }

  // Horizontal bars: a ranking, or the effects behind a change.
  const effects = result.form === 'drivers';
  const values = result.series[0].values;
  const before = result.series[1]?.values;
  const reach = [...numbers(values), ...numbers(before ?? []), 0];
  const high = Math.max(...reach);
  const low = Math.min(...reach);
  // Bars that all start at the same side run on a rail, with their values in a column behind it.
  const railed = !effects && low >= 0;
  const signed = (v: number | null, f = format) => `${effects && (v ?? 0) > 0 ? '+' : ''}${f(v)}`;
  // Space for the value labels next to the bars, from the width that their text takes.
  const wide = (texts: string[], letter: number) =>
    Math.max(0, ...texts.map((t) => t.length * letter + 14));
  const names = wide(
    result.categories.map((c) => shorten(c, nameLength)),
    6.5,
  );
  const left = wide(
    values.filter((v) => (v ?? 0) < 0).map((v) => signed(v)),
    7,
  );
  const right = wide(
    values.filter((v) => (v ?? 0) >= 0).map((v) => signed(v)),
    7,
  );
  const plot = Math.max(width - names, 80);
  const perPixel = (high - low || 1) / Math.max(plot - left - right, plot * 0.3);
  tip = (i) => {
    const rows = [{ value: signed(values[i], full), name: result.series[0].name }];
    if (before) {
      rows.push({ value: full(before[i]), name: 'period before' });
      const change = result.measure && describeChange(values[i], before[i], result.measure);
      if (change && change.direction !== 'flat')
        rows.push({ value: change.size, name: change.direction });
    }
    if (effects) {
      rows.push(
        { value: result.table.rows[i][2], name: 'now' },
        { value: result.table.rows[i][3], name: 'period before' },
      );
    }
    return { title: result.categories[i], rows };
  };
  // Orange, not red: a fall can be good news. In a ranking the first one stands out.
  const colours = values.map((v, i) =>
    (v ?? 0) < 0 ? p.series[1] : railed && i === 0 && values.length > 1 ? p.lead : p.series[0],
  );
  return finish({
    type: 'bar',
    data: {
      labels: result.categories,
      datasets: [
        {
          label: result.series[0].name,
          data: values,
          backgroundColor: colours,
          hoverBackgroundColor: colours,
          borderRadius: 5,
          borderSkipped: 'start',
          maxBarThickness: 18,
          categoryPercentage: 0.8,
          barPercentage: 0.9,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      interaction: { mode: 'index', axis: 'y', intersect: false },
      scales: {
        x: {
          display: false,
          min: low - left * perPixel,
          max: high + right * perPixel,
        },
        y: {
          grid: { display: false },
          border: { display: !effects && !railed, color: p.axis },
          ticks: {
            color: p.ink,
            font,
            autoSkip: false,
            padding: 8,
            callback: (_, i) => shorten(result.categories[i], nameLength),
          },
        },
      },
    },
    plugins: [
      {
        id: 'ends',
        beforeDatasetsDraw(chart: Chart) {
          if (!railed) return;
          const { ctx, scales } = chart;
          const [from, to] = [scales['x'].getPixelForValue(0), scales['x'].getPixelForValue(high)];
          ctx.save();
          ctx.fillStyle = p.track;
          for (const bar of chart.getDatasetMeta(0).data) {
            const { height } = bar.getProps(['height'], true) as unknown as { height: number };
            ctx.beginPath();
            ctx.roundRect(from, bar.y - height / 2, Math.max(to - from, 1), height, [0, 5, 5, 0]);
            ctx.fill();
          }
          ctx.restore();
        },
        afterDatasetsDraw(chart: Chart) {
          const { ctx, chartArea: area, scales } = chart;
          const x = scales['x'];
          ctx.save();
          if (effects) {
            ctx.fillStyle = p.axis;
            ctx.fillRect(Math.round(x.getPixelForValue(0)), area.top, 1, area.height);
          }
          ctx.font = `600 12px ${FONT}`;
          ctx.textBaseline = 'middle';
          chart.getDatasetMeta(0).data.forEach((bar, i) => {
            const v = values[i];
            if (v === null) return;
            const { height } = bar.getProps(['height'], true) as unknown as { height: number };
            let end = x.getPixelForValue(v);
            const old = before?.[i] ?? null;
            if (old !== null) {
              const mark = x.getPixelForValue(old);
              ctx.fillStyle = p.surface;
              ctx.fillRect(mark - 2, bar.y - height / 2 - 3, 4, height + 6);
              ctx.fillStyle = p.muted;
              ctx.fillRect(mark - 1, bar.y - height / 2 - 3, 2, height + 6);
              if (v >= 0) end = Math.max(end, mark);
              else end = Math.min(end, mark);
            }
            ctx.fillStyle = p.ink;
            ctx.textAlign = railed || v < 0 ? 'right' : 'left';
            ctx.fillText(signed(v), railed ? area.right : end + (v < 0 ? -7 : 7), bar.y + 1);
          });
          ctx.restore();
        },
      },
    ],
  });
}

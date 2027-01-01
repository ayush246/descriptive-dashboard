import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Chart as ChartJs, Plugin } from 'chart.js';
import { Result } from '../core/compute';
import { formatValue } from '../core/format';
import { FONT, draw } from './chart-options';
import { PALETTE, seriesColour } from './palette';
import { hideTip } from './tooltip';

type Drawn = ChartJs & { moment?: number | null };

/** The moment under the pointer in one time chart, so that the others can mark it too. */
const moment = signal<string | null>(null);

@Component({
  selector: 'app-chart',
  template: `
    @if (legend().length) {
      <ul class="legend">
        @for (item of legend(); track item.name) {
          <li>
            <button
              type="button"
              [class.faded]="lit() !== null && lit() !== $index"
              [attr.aria-pressed]="pinned() === $index"
              (mouseenter)="over.set($index)"
              (mouseleave)="over.set(null)"
              (click)="pinned.set(pinned() === $index ? null : $index)"
            >
              <span
                class="key"
                [class.line]="result().form === 'line'"
                [style.background]="item.colour"
              ></span
              >{{ item.name }}
            </button>
          </li>
        }
      </ul>
    }
    @if (result().form === 'line' && result().before) {
      <p class="legend">
        <span class="key line" [style.background]="colours.series[0]"></span>This period
        <span class="key line old" [style.background]="colours.axis"></span>Period before
      </p>
    }
    @if (marked()) {
      <p class="legend"><span class="mark"></span>Period before</p>
    }
    @if (scale(); as s) {
      <p class="legend">
        <span>{{ s.low }}</span><span class="ramp" [style.background]="s.gradient"></span
        ><span>{{ s.high }}</span>
      </p>
    }
    <div class="plot">
      <canvas #canvas role="img" [attr.aria-label]="label()" (mouseleave)="unmark()"></canvas>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
    }
    .plot {
      position: relative;
      flex: 1;
      min-height: 0;
    }
    canvas {
      position: absolute;
      inset: 0;
    }
    .mark {
      width: 2px;
      height: 12px;
      background: var(--muted);
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 2px 14px;
      margin: 0 0 4px;
      padding: 0;
      list-style: none;
      font-size: 12px;
      color: var(--muted);
    }
    .legend button {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0 -6px;
      padding: 2px 6px;
      border: 0;
      border-radius: 6px;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .legend button:hover,
    .legend button[aria-pressed='true'] {
      background: var(--sunk);
      color: var(--ink);
    }
    .faded .key {
      opacity: 0.3;
    }
    .old {
      margin-left: 8px;
    }
    .key {
      width: 10px;
      height: 10px;
      border-radius: 3px;
    }
    .key.line {
      width: 14px;
      height: 3px;
      border-radius: 2px;
    }
    .ramp {
      width: 90px;
      height: 8px;
      border-radius: 4px;
    }
    p.legend {
      gap: 8px;
    }
  `,
})
export class Chart {
  readonly result = input.required<Result>();
  readonly label = input('');
  readonly live = input(false);
  /** Position of the bar that was clicked. */
  readonly pick = output<number>();

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly library = signal<typeof import('./chartjs') | null>(null);
  private readonly width = signal(0);
  private chart?: Drawn;
  private drawn = '';
  private drawnWidth = 0;
  private pointed = false;
  private marks?: Plugin;

  /** The series that the legend points out: under the pointer, or else the one clicked. */
  protected readonly over = signal<number | null>(null);
  protected readonly pinned = signal<number | null>(null);
  protected readonly lit = computed(() => {
    const at = this.over() ?? this.pinned();
    return at !== null && at < this.legend().length ? at : null;
  });
  protected readonly colours = PALETTE;

  protected readonly legend = computed(() => {
    const r = this.result();
    if ((r.form !== 'line' && r.form !== 'stacked') || r.series.length < 2) return [];
    return r.series.map((s) => ({ name: s.name, colour: seriesColour(s.slot) }));
  });
  protected readonly marked = computed(
    () => this.result().form === 'bar' && !!this.result().series[1],
  );

  protected readonly scale = computed(() => {
    const r = this.result();
    if (r.form !== 'heatmap') return null;
    const values = r.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
    return {
      low: formatValue(Math.min(...values), r.measure?.unit),
      high: formatValue(Math.max(...values), r.measure?.unit),
      gradient: `linear-gradient(90deg, ${PALETTE.ramp.join(',')})`,
    };
  });

  constructor() {
    let gone = false;
    inject(DestroyRef).onDestroy(() => {
      gone = true;
      this.unmark();
      if (!this.chart) return;
      hideTip(this.chart);
      this.chart.destroy();
    });

    effect((onCleanup) => {
      const box = this.canvas().nativeElement.parentElement!;
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        if (box.clientWidth && box.clientHeight) this.width.set(box.clientWidth);
      });
      observer.observe(box);
      onCleanup(() => observer.disconnect());
      // Text drawn before the font is there would keep the wrong one.
      const font = document.fonts?.load(`12px ${FONT}`).catch(() => undefined);
      void Promise.all([import('./chartjs'), font]).then(([library]) => {
        if (!gone) this.library.set(library);
      });
    });

    effect(() => {
      const library = this.library();
      const width = this.width();
      if (library && width) this.draw(library, width);
    });

    effect(() => {
      this.lit();
      // New data is drawn, and faded, by the effect above.
      untracked(() => {
        if (!this.chart || !this.legend().length) return;
        this.fade(this.chart.data);
        this.chart.update('none');
      });
    });

    effect(() => {
      const label = moment();
      const { form, categories } = this.result();
      const chart = this.chart;
      if (!chart || (form !== 'line' && form !== 'stacked')) return;
      const at = label === null ? -1 : categories.indexOf(label);
      const next = at < 0 ? null : at;
      if ((chart.moment ?? null) === next) return;
      chart.moment = next;
      chart.draw();
    });
  }

  private draw({ Chart: Library }: typeof import('./chartjs'), width: number): void {
    const result = this.result();
    const config = draw(result, width);
    untracked(() => this.fade(config.data));
    this.marks = config.plugins?.[0];
    const again = !!this.chart && this.drawn === result.form;
    const size = this.width() !== this.drawnWidth;
    this.drawnWidth = this.width();
    const calm =
      this.live() ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      (!!this.drawn && (!again || size)) ||
      !this.onScreen();
    const options = {
      ...config.options,
      ...(calm ? { animation: false as const } : {}),
      onClick: (_: unknown, hit: { index: number }[]) => {
        if (hit.length && this.clickable()) this.pick.emit(hit[0].index);
      },
      onHover: (_: unknown, hit: { index: number }[], chart: ChartJs) => {
        chart.canvas.style.cursor = hit.length && this.clickable() ? 'pointer' : '';
        const { form, categories } = this.result();
        if (form !== 'line' && form !== 'stacked') return;
        this.pointed = hit.length > 0;
        moment.set(hit.length ? categories[hit[0].index] : null);
      },
    };
    if (this.chart && again) {
      // In place, so that marks move to their new values, and a tooltip stays open on live data.
      if (!this.live()) hideTip(this.chart);
      this.chart.data = config.data;
      this.chart.options = options as never;
      this.chart.update(calm ? 'none' : undefined);
      return;
    }
    if (this.chart) hideTip(this.chart);
    this.chart?.destroy();
    this.chart = new Library(this.canvas().nativeElement, {
      ...config,
      options,
      // Chart.js keeps its first plugins, so this one looks up the marks of the latest data.
      plugins: [
        {
          id: 'marks',
          beforeDatasetsDraw: (c: ChartJs) =>
            void this.marks?.beforeDatasetsDraw?.(c, { cancelable: true }, {}),
          afterDatasetsDraw: (c: ChartJs) =>
            void this.marks?.afterDatasetsDraw?.(c, {} as never, {}, false),
        },
      ],
    } as never);
    this.drawn = result.form;
  }

  /** Only what can be seen moves. A long board would otherwise animate dozens of charts at once. */
  private onScreen(): boolean {
    const { top, bottom } = this.canvas().nativeElement.getBoundingClientRect();
    return bottom > 0 && top < innerHeight;
  }

  private fade(data: ChartJs['data']): void {
    if (!this.legend().length) return;
    const lit = this.lit();
    this.legend().forEach(({ colour }, i) => {
      const set = data.datasets[i];
      if (!set) return;
      const now = lit === null || lit === i ? colour : `${colour}2e`;
      if (this.result().form === 'line') set.borderColor = now;
      else set.backgroundColor = now;
    });
  }

  /** Chart.js does not report that the pointer left, so the mark on other charts would stay. */
  protected unmark(): void {
    if (!this.pointed) return;
    this.pointed = false;
    moment.set(null);
  }

  private clickable(): boolean {
    const { form } = this.result();
    return form === 'bar' || form === 'drivers';
  }
}

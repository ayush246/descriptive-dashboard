import { Component, computed, inject, input } from '@angular/core';
import { compute } from '../core/compute';
import { formatValue } from '../core/format';
import { WidgetSpec } from '../core/model';
import { dimensions } from '../core/query';
import { Store } from '../core/store';
import { Chart } from './chart';
import { Delta } from './delta';
import { sparkPath } from './spark';

/** The inside of a widget. Also used as the live preview in the builder. */
@Component({
  selector: 'app-widget-view',
  imports: [Chart, Delta],
  template: `
    @let r = result();
    @if (r.form === 'note') {
      <p class="note">{{ spec().text || 'Empty note. Edit it to add text.' }}</p>
    } @else if (r.form === 'empty') {
      <p class="empty">{{ r.caption }}</p>
    } @else if (r.form === 'kpi' && !asTable()) {
      <div class="kpi">
        <p class="value">{{ value() }}</p>
        @if (r.change; as c) {
          <app-delta [change]="c" />
        }
        @if (r.caption) {
          <p class="before">{{ r.caption }}</p>
        }
        @if (spark(); as d) {
          <svg class="spark" viewBox="1 0 98 40" preserveAspectRatio="none" aria-hidden="true">
            <path class="area" [attr.d]="d.area" />
            <path [attr.d]="d.line" />
          </svg>
        }
      </div>
    } @else {
      @if (r.caption && captioned()) {
        <p class="caption">{{ r.caption }}</p>
      }
      @if (asTable() || r.form === 'table') {
        <div class="scroll" tabindex="0" role="region" [attr.aria-label]="spec().title + ', table'">
          <table>
            <thead>
              <tr>
                @for (c of r.table.columns; track $index) {
                  <th scope="col">{{ c }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of r.table.rows; track $index; let i = $index) {
                <tr>
                  @for (cell of row; track $index; let first = $first) {
                    @if (first) {
                      <th scope="row">
                        @if (r.keys[i]) {
                          <button
                            type="button"
                            class="link"
                            title="Filter the board by this"
                            (click)="pick(i)"
                          >
                            {{ cell }}
                          </button>
                        } @else {
                          {{ cell }}
                        }
                        @if (bars()[i]; as share) {
                          <span class="rail"><span [style.width.%]="share"></span></span>
                        }
                      </th>
                    } @else {
                      <td [class]="$index === 3 ? (r.tones?.[i] ?? '') : ''">{{ cell }}</td>
                    }
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <app-chart
          class="chart"
          [result]="r"
          [live]="!!store.live()"
          [label]="spec().title + '. ' + r.caption"
          (pick)="pick($event)"
        />
      }
    }
  `,
  styleUrl: './widget-view.scss',
})
export class WidgetView {
  protected readonly store = inject(Store);
  readonly spec = input.required<WidgetSpec>();
  readonly asTable = input(false);
  /** Off where the same chart is already described next to it. */
  readonly captioned = input(true);
  /** Off in the builder, where a click should not change the board behind it. */
  readonly interactive = input(true);

  readonly result = computed(() => compute(this.spec(), this.store.context()!));
  protected readonly value = computed(() =>
    formatValue(this.result().value, this.result().measure?.unit),
  );

  /** In a ranking, each row as a share of the longest, for the small bar under its name. */
  protected readonly bars = computed(() => {
    const r = this.result();
    // Twice the degrees is not twice as warm, so lengths would mislead there.
    if (r.form !== 'table' || r.measure?.unit === '°C') return [];
    const values = r.series[0].values.map((v) => v ?? 0);
    const most = Math.max(...values);
    return most > 0 && Math.min(...values) >= 0 ? values.map((v) => (v / most) * 100) : [];
  });

  protected readonly spark = computed(() => {
    const values = (this.result().series[0]?.values ?? []).filter((v): v is number => v !== null);
    const line = sparkPath(values);
    return line ? { line, area: sparkPath(values, true) } : null;
  });

  protected pick(index: number): void {
    const key = this.result().keys[index];
    const field = this.spec().by ?? dimensions(this.store.dataset()!)[0];
    if (this.interactive() && key && field) this.store.toggleFilter(field, key);
  }
}

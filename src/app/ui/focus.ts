import { Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Widget } from '../core/model';
import { Store } from '../core/store';
import { download } from './download';
import { Icon } from './icon';
import { Shell } from './shell';
import { ToneTag } from './tone';
import { WidgetView } from './widget-view';

/** One chart, large, with its numbers and what the analysis says about the same measure. */
@Component({
  selector: 'app-focus',
  imports: [Icon, MatButtonModule, MatDialogModule, ToneTag, WidgetView],
  template: `
    <header>
      <h2 mat-dialog-title>{{ widget.title }}</h2>
      <button matButton="outlined" type="button" (click)="save()">
        <app-icon matButtonIcon name="download" />CSV
      </button>
      <button matButton="outlined" type="button" (click)="edit()">
        <app-icon matButtonIcon name="edit" />Edit
      </button>
      <button matIconButton type="button" aria-label="Close" mat-dialog-close>
        <app-icon name="close" />
      </button>
    </header>
    <mat-dialog-content>
      <app-widget-view class="chart" [spec]="large" />
      @if (widget.type !== 'table') {
        <section aria-label="Numbers">
          <h3>Numbers</h3>
          <app-widget-view [spec]="widget" [asTable]="true" [captioned]="false" />
        </section>
      }
      <section class="related" aria-label="Insights about this measure">
        <h3>What stands out in this measure</h3>
        <div>
          @for (i of related(); track i.id) {
            <article>
              <app-tone [tone]="i.tone" />
              <strong>{{ i.title }}</strong>
              <p>{{ i.detail }}</p>
            </article>
          } @empty {
            <p>Nothing stands out in this period.</p>
          }
        </div>
      </section>
    </mat-dialog-content>
  `,
  styleUrl: './focus.scss',
})
export class Focus {
  private readonly store = inject(Store);
  private readonly shell = inject(Shell);
  private readonly dialog = inject<MatDialogRef<Focus>>(MatDialogRef);
  protected readonly widget = inject<Widget>(MAT_DIALOG_DATA);

  /** A single number has room for its trend here. */
  protected readonly large: Widget =
    this.widget.type === 'kpi' && this.store.dataset()?.dateField
      ? { ...this.widget, type: 'line' }
      : this.widget;
  protected readonly related = computed(() =>
    this.store
      .insights()
      .filter((i) => i.evidence?.measure === this.widget.measure)
      .slice(0, 4),
  );

  protected save(): void {
    void download(this.widget, this.store.context()!);
  }

  protected edit(): void {
    this.dialog.close();
    const { type, title, measure, by, split, filters, text, id } = this.widget;
    void this.shell.chart({
      spec: { type, title, measure, by, split, filters, text },
      widgetId: id,
    });
  }
}

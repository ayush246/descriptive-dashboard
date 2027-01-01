import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Gridster, GridsterConfig, GridsterItem } from 'angular-gridster2';
import { Widget } from '../core/model';
import { Store } from '../core/store';
import { Art } from './art';
import { download } from './download';
import { Icon } from './icon';
import { Shell } from './shell';
import { WidgetView } from './widget-view';

@Component({
  selector: 'app-board',
  imports: [
    Art,
    Gridster,
    GridsterItem,
    Icon,
    MatButtonModule,
    MatMenuModule,
    MatTooltipModule,
    WidgetView,
  ],
  template: `
    @if (!store.board().widgets.length) {
      <div class="blank panel">
        <app-art name="board" />
        <h2>This board is empty</h2>
        <p>Press Ctrl K and describe a chart, or add one yourself.</p>
        <div class="row">
          <button matButton="filled" type="button" (click)="shell.newChart()">
            <app-icon matButtonIcon name="plus" />Add a chart
          </button>
          <button matButton="outlined" type="button" (click)="store.resetBoard()">
            Use the suggested charts
          </button>
        </div>
      </div>
    } @else {
      <gridster [options]="options()">
        @for (w of store.board().widgets; track w.id) {
          <gridster-item [item]="w" [id]="'chart-' + w.id" [attr.aria-label]="w.title">
            <article class="panel" [class.editing]="store.editing()">
              <header>
                @if (store.editing()) {
                  <app-icon class="grip" name="move" />
                }
                <h2 [title]="w.title">{{ w.title }}</h2>
                <div class="tools">
                  @if (!store.editing() && w.type !== 'note') {
                    <button
                      matIconButton
                      type="button"
                      matTooltip="Look closer"
                      [attr.aria-label]="'Look closer at ' + w.title"
                      (click)="shell.focus(w)"
                    >
                      <app-icon name="expand" />
                    </button>
                  }
                  <button
                    matIconButton
                    type="button"
                    [attr.aria-label]="'Options for ' + w.title"
                    [matMenuTriggerFor]="menu"
                  >
                    <app-icon name="more" />
                  </button>
                  <mat-menu #menu="matMenu" xPosition="before">
                    <button mat-menu-item type="button" (click)="edit(w)">Edit</button>
                    @if (w.type !== 'note') {
                      @if (w.type !== 'kpi' && w.type !== 'table') {
                        <button mat-menu-item type="button" (click)="flip(w.id)">
                          {{ tables().has(w.id) ? 'Show as chart' : 'Show as table' }}
                        </button>
                      }
                      <button mat-menu-item type="button" (click)="download(w)">
                        Download CSV
                      </button>
                    }
                    <button mat-menu-item type="button" (click)="store.duplicate(w)">
                      Duplicate
                    </button>
                    <button mat-menu-item type="button" (click)="store.removeWidget(w)">
                      Remove
                    </button>
                  </mat-menu>
                </div>
              </header>
              <div class="body">
                <app-widget-view
                  [spec]="w"
                  [asTable]="tables().has(w.id)"
                  [interactive]="!store.editing()"
                />
              </div>
            </article>
          </gridster-item>
        }
      </gridster>
    }
  `,
  styleUrl: './board.scss',
})
export class BoardView {
  protected readonly store = inject(Store);
  protected readonly shell = inject(Shell);
  protected readonly tables = signal<ReadonlySet<string>>(new Set());

  protected readonly options = computed<GridsterConfig>(() => {
    const editing = this.store.editing();
    return {
      gridType: 'verticalFixed',
      fixedRowHeight: 74,
      setGridSize: true,
      compactType: 'compactUp',
      displayGrid: editing ? 'always' : 'none',
      minCols: 12,
      maxCols: 12,
      minRows: 1,
      maxRows: 400,
      maxItemRows: 20,
      minItemCols: 2,
      minItemRows: 2,
      margin: 14,
      outerMargin: false,
      mobileBreakpoint: 700,
      keepFixedHeightInMobile: true,
      keepOrderInMobile: true,
      orderItemsInDom: true,
      pushItems: true,
      disableWarnings: true,
      draggable: {
        enabled: editing,
        keyboard: editing,
        ignoreContent: true,
        dragHandleClass: 'editing',
      },
      resizable: { enabled: editing, keyboard: editing },
      itemChangeCallback: (item) => this.store.moveWidget((item as Widget).id, item as Widget),
    };
  });

  private readonly grid = viewChild(Gridster);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect((onCleanup) => {
      const grid = this.grid();
      if (!grid || typeof ResizeObserver === 'undefined') return;
      // The grid fixes its own width, so it does not notice the panel next to it opening.
      let width = host.clientWidth;
      const observer = new ResizeObserver(() => {
        if (host.clientWidth === width) return;
        width = host.clientWidth;
        // Not at once: changing the layout while it is being measured is an error.
        requestAnimationFrame(() => grid.onResize());
      });
      observer.observe(host);
      onCleanup(() => observer.disconnect());
    });
  }

  protected edit(w: Widget): void {
    const { type, title, measure, by, split, filters, text } = w;
    void this.shell.chart({
      spec: { type, title, measure, by, split, filters, text },
      widgetId: w.id,
    });
  }

  protected flip(id: string): void {
    this.tables.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected download(w: Widget): void {
    void download(w, this.store.context()!);
  }
}

import { Component, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { ask, examples } from '../core/ask';
import { LIVE_SOURCES, SNAPSHOT_SOURCES } from '../core/feeds';
import { Store } from '../core/store';
import { Icon, IconName, dataIcon } from './icon';
import { Shell } from './shell';
import { WidgetView } from './widget-view';

interface Option {
  group: string;
  icon: IconName;
  label: string;
  hint?: string;
  /** Other words that find it. */
  words?: string;
  /** Stays open after choosing. */
  stay?: boolean;
  run: () => void;
}

/** Opened with Ctrl K: goes anywhere, and turns a question into a chart. */
@Component({
  selector: 'app-command',
  imports: [Icon, MatDialogModule, WidgetView],
  template: `
    <div class="ask">
      <app-icon name="ask" />
      <input
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls="command-list"
        [attr.aria-activedescendant]="options().length ? 'command-' + active() : null"
        [attr.aria-label]="onBoard ? 'Search, or ask for a chart' : 'Search'"
        [placeholder]="onBoard ? 'Search, or ask: ' + samples[0] : 'Search feeds and commands'"
        [value]="query()"
        (input)="query.set($any($event.target).value)"
        (keydown)="key($event)"
      />
    </div>
    <div id="command-list" class="list" role="listbox" aria-label="Results">
      @for (o of options(); track o.group + o.label; let i = $index) {
        @if (o.group !== options()[i - 1]?.group) {
          <p role="presentation">{{ o.group }}</p>
        }
        <div
          role="option"
          [id]="'command-' + i"
          [attr.aria-selected]="i === active()"
          (mousemove)="active.set(i)"
          (click)="choose(o)"
        >
          <app-icon [name]="o.icon" /><span>{{ o.label }}</span>
          @if (o.hint) {
            <small>{{ o.hint }}</small>
          }
        </div>
      } @empty {
        <p class="none">Nothing found for “{{ query() }}”.</p>
      }
    </div>
    @if (answer(); as spec) {
      <div class="preview" [class.small]="spec.type === 'kpi'">
        <app-widget-view [spec]="spec" [interactive]="false" />
      </div>
    }
  `,
  styleUrl: './command.scss',
})
export class Command {
  private readonly store = inject(Store);
  private readonly shell = inject(Shell);
  private readonly router = inject(Router);
  private readonly dialog = inject<MatDialogRef<Command>>(MatDialogRef);

  protected readonly query = signal('');
  protected readonly onBoard =
    this.router.url.startsWith('/d/') && !!this.store.context() && !this.store.connecting();
  protected readonly samples = this.onBoard
    ? examples(this.store.dataset()!, this.store.measures())
    : [];
  protected readonly active = linkedSignal({ source: this.query, computation: () => 0 });

  protected readonly answer = computed(() => {
    const question = this.query().trim();
    if (!this.onBoard || question.length < 3) return null;
    // Only the names matter here, not the rows, so live data does not have to be followed.
    const { spec, understood } = ask(question, this.store.dataset()!, this.store.measures());
    return understood ? spec : null;
  });

  private readonly fixed: Option[] = [
    ...(this.onBoard
      ? [
          this.command('plus', 'Add a chart', () => void this.shell.newChart(), 'new widget'),
          this.command(
            'layout',
            this.store.editing() ? 'Finish customizing' : 'Customize this board',
            () => this.store.editing.set(!this.store.editing()),
            'edit layout move resize',
          ),
          this.command(
            'bulb',
            this.store.panelOpen() ? 'Hide insights' : 'Show insights',
            () => this.store.panelOpen.set(!this.store.panelOpen()),
            'panel',
          ),
          this.command('settings', 'Data and measures', () => void this.shell.measures(), 'ratio'),
        ]
      : []),
    this.command('upload', 'Import a file', () => this.shell.pickFile(), 'csv excel json data'),
  ];
  private readonly places: Option[] = [
    this.place('home', 'Overview', '/'),
    this.place('tasks', 'Actions', '/actions'),
    ...LIVE_SOURCES.map((s) => this.place(dataIcon(s.id), s.name, `/d/${s.id}`, s.topic)),
    ...SNAPSHOT_SOURCES.map((s) => this.place(dataIcon(s.id), s.name, `/d/${s.id}`, s.topic)),
    this.place('shop', 'Sample shop', '/d/sample'),
    ...this.store.imported().map((d) => this.place('file', d.name, `/d/${d.id}`)),
  ];

  protected readonly options = computed<Option[]>(() => {
    const query = this.query().trim().toLowerCase();
    const spec = this.answer();
    const charts: Option[] = spec
      ? [
          {
            group: 'Charts',
            icon: 'chart',
            label: `Add “${spec.title}”`,
            hint: this.store.board().name,
            run: () => this.add(),
          },
          {
            group: 'Charts',
            icon: 'edit',
            label: 'Adjust it first',
            run: () => void this.shell.chart({ spec: { ...spec, title: '' }, question: query }),
          },
        ]
      : query
        ? []
        : this.samples.slice(0, 3).map((sample) => ({
            group: 'Ask for a chart',
            icon: 'chart',
            label: sample,
            stay: true,
            run: () => this.query.set(sample),
          }));
    const found = [...this.fixed, ...this.places].filter((o) =>
      query
        .split(/\s+/)
        .every((word) =>
          `${o.label} ${o.hint ?? ''} ${o.words ?? ''}`.toLowerCase().includes(word),
        ),
    );
    return [...charts, ...found];
  });

  constructor() {
    effect(() => {
      const id = `command-${this.active()}`;
      requestAnimationFrame(() =>
        document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' }),
      );
    });
  }

  protected key(event: KeyboardEvent): void {
    const count = this.options().length;
    if (!count) return;
    if (event.key === 'ArrowDown') this.active.update((i) => (i + 1) % count);
    else if (event.key === 'ArrowUp') this.active.update((i) => (i - 1 + count) % count);
    else if (event.key === 'Enter') this.choose(this.options()[this.active()]);
    else return;
    event.preventDefault();
  }

  protected choose(option: Option): void {
    if (!option.stay) this.dialog.close();
    option.run();
  }

  private add(): void {
    const id = this.store.saveDraft(this.answer()!);
    // After the dialog has given the focus back, which would scroll to the top again.
    this.dialog
      .afterClosed()
      .subscribe(() =>
        setTimeout(
          () =>
            document
              .getElementById(`chart-${id}`)
              ?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
          150,
        ),
      );
  }

  private command(icon: IconName, label: string, run: () => void, words = ''): Option {
    return { group: 'Commands', icon, label, words, run };
  }

  private place(icon: IconName, label: string, url: string, hint?: string): Option {
    return { group: 'Go to', icon, label, hint, run: () => void this.router.navigateByUrl(url) };
  }
}

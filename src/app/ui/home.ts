import { BreakpointObserver } from '@angular/cdk/layout';
import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { LIVE_SOURCES, SNAPSHOT_SOURCES } from '../core/feeds';
import { map } from 'rxjs';
import { Hub } from '../core/hub';
import { Tone } from '../core/model';
import { Store } from '../core/store';
import { Art } from './art';
import { Delta } from './delta';
import { Globe } from './globe';
import { Icon, IconName } from './icon';
import { remember, remembered } from './remember';
import { Shell } from './shell';
import { sparkPath } from './spark';

type Show = 'all' | 'live' | 'daily';

/** Every feed at a glance: first what needs attention, then all numbers. */
@Component({
  selector: 'app-home',
  imports: [
    Art,
    Delta,
    Globe,
    Icon,
    MatButtonModule,
    MatButtonToggleModule,
    MatTooltipModule,
    NgTemplateOutlet,
    RouterLink,
  ],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnInit, OnDestroy {
  protected readonly hub = inject(Hub);
  protected readonly store = inject(Store);
  protected readonly shell = inject(Shell);
  protected readonly spark = sparkPath;
  protected readonly show = signal<Show>('all');
  protected readonly confirming = signal('');

  /** A table does not fit on a small screen. */
  protected readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 1100px)')
      .pipe(map((s) => s.matches)),
    { initialValue: false },
  );
  protected readonly view = signal<'table' | 'cards'>(
    remembered('dd:feeds') === 'cards' ? 'cards' : 'table',
  );
  protected readonly streams = LIVE_SOURCES.length;
  /** The latest speeds, for the small trend. */
  protected readonly rates = signal<number[]>([]);

  private readonly feeds = [
    ...LIVE_SOURCES.map((s) => ({ source: s, live: true })),
    ...SNAPSHOT_SOURCES.map((s) => ({ source: s, live: false })),
  ];
  protected readonly cards = computed(() =>
    this.feeds.filter((f) => this.show() === 'all' || f.live === (this.show() === 'live')),
  );
  protected readonly previews = computed(() =>
    this.feeds.map((f) => ({ ...f, preview: this.hub.preview(f.source.id) })),
  );
  protected readonly attention = computed(() =>
    this.previews().filter((f) => f.preview.finding?.tone === 'bad'),
  );
  protected readonly waiting = computed(
    () => this.previews().filter((f) => f.preview.state === 'loading').length,
  );
  protected readonly summary = computed(() => {
    const n = this.attention().length;
    const late = this.waiting();
    if (!this.hub.ready()) return 'Connecting to the public feeds…';
    const need = n
      ? `${n} of ${this.hub.count} feeds ${n === 1 ? 'needs' : 'need'} attention`
      : 'Nothing needs attention';
    return late ? `${need} so far, ${late} still loading.` : `${need}.`;
  });

  constructor() {
    effect(() => remember('dd:feeds', this.view() === 'cards' ? 'cards' : ''));
    effect(() => {
      const rate = this.hub.rate();
      if (rate) untracked(() => this.rates.update((all) => [...all.slice(-29), rate]));
    });
  }

  protected sign(tone: Tone): IconName {
    return tone === 'bad' ? 'alert' : tone === 'good' ? 'check' : 'info';
  }

  ngOnInit(): void {
    this.hub.start();
  }

  ngOnDestroy(): void {
    this.hub.stopSoon();
  }

  protected rate(n: number): string {
    return n < 10 ? n.toFixed(1) : n.toFixed(0);
  }

  protected remove(id: string): void {
    this.confirming.set('');
    void this.store.removeDataset(id);
  }
}

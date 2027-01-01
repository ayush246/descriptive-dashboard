import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatSidenavContainer, MatSidenavModule } from '@angular/material/sidenav';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { LIVE_SOURCES, SNAPSHOT_SOURCES } from './core/feeds';
import { Hub } from './core/hub';
import { Store } from './core/store';
import { Art } from './ui/art';
import { Icon, dataIcon } from './ui/icon';
import { Rail } from './ui/rail';
import { remember, remembered } from './ui/remember';
import { Shell } from './ui/shell';

@Component({
  imports: [
    Art,
    Icon,
    MatButtonModule,
    MatSidenavModule,
    MatTooltipModule,
    Rail,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
  ],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(document:dragover)': 'drag($event)',
    '(document:dragleave)': 'dragEnd($event)',
    '(document:drop)': 'drop($event)',
  },
})
export class App {
  protected readonly store = inject(Store);
  protected readonly shell = inject(Shell);
  protected readonly hub = inject(Hub);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  private readonly main = viewChild<ElementRef<HTMLElement>>('main');

  protected readonly streams = LIVE_SOURCES;
  protected readonly daily = SNAPSHOT_SOURCES;
  protected readonly icon = dataIcon;
  protected readonly mac = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform);
  protected readonly dropping = signal(false);
  protected readonly navOpen = signal(false);
  private readonly folded = signal(remembered('dd:nav') === 'slim');
  private readonly frame = viewChild<MatSidenavContainer>('frame');

  private readonly screens = inject(BreakpointObserver);
  protected readonly navDocked = this.matches('(min-width: 1000px)');
  protected readonly panelDocked = this.matches('(min-width: 1360px)');

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  /** Only icons. In the drawer of a small screen there is room for the names. */
  protected readonly slim = Object.assign(
    computed(() => this.folded() && this.navDocked()),
    { set: (on: boolean) => this.folded.set(on) },
  );
  /** Where this page is. */
  protected readonly crumbs = computed(() => {
    const [, page, id] = this.url().split(/[/?#]/);
    if (page === 'actions') return ['Workspace', 'Actions'];
    if (page !== 'd') return ['Workspace', 'Overview'];
    const group = id.startsWith('live-')
      ? 'Streaming'
      : id.startsWith('feed-')
        ? 'Daily'
        : 'Your data';
    return [group, this.store.nameOf(decodeURIComponent(id))];
  });

  /** The panel belongs to a board, so it is only there when one is on screen. */
  protected readonly panelShown = computed(
    () =>
      this.url().startsWith('/d/') &&
      this.store.panelOpen() &&
      !!this.store.dataset() &&
      !this.store.connecting() &&
      !this.store.failed(),
  );

  constructor() {
    effect(() => this.store.panelOpen.set(this.panelDocked()));
    effect(() => {
      remember('dd:nav', this.folded() ? 'slim' : '');
      this.slim();
      // The page next to it takes the space once the new width is there.
      setTimeout(() => this.frame()?.updateContentMargins());
    });
    effect(() => {
      this.url();
      this.navOpen.set(false);
      this.main()?.nativeElement.parentElement?.scrollTo?.(0, 0);
    });
    effect(() => {
      const toast = this.store.toast();
      if (!toast) return this.snack.dismiss();
      const bar = this.snack.open(toast.text, toast.undo ? 'Undo' : undefined, {
        duration: toast.undo ? 8000 : 5000,
      });
      bar.onAction().subscribe(() => toast.undo?.());
      bar.afterDismissed().subscribe(() => {
        if (this.store.toast() === toast) this.store.toast.set(null);
      });
    });
  }

  private matches(query: string) {
    return toSignal(this.screens.observe(query).pipe(map((s) => s.matches)), {
      initialValue: this.screens.isMatched(query),
    });
  }

  protected shortcut(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    void this.shell.command();
  }

  protected drag(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dropping.set(true);
  }

  protected dragEnd(event: DragEvent): void {
    // Moving between elements also fires this, but then there is an element that is entered.
    if (!event.relatedTarget) this.dropping.set(false);
  }

  protected drop(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dropping.set(false);
    void this.shell.importFile(event.dataTransfer.files[0]);
  }
}

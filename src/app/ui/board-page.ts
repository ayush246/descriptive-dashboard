import { Component, OnDestroy, computed, effect, inject, input, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { Store } from '../core/store';
import { Art } from './art';
import { BoardView } from './board';
import { Icon } from './icon';
import { Shell } from './shell';
import { Toolbar } from './toolbar';

/** One dataset: its boards, filters and the summary. The insights are in the panel next to it. */
@Component({
  selector: 'app-board-page',
  imports: [
    Art,
    BoardView,
    Icon,
    MatButtonModule,
    MatMenuModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    RouterLink,
    Toolbar,
  ],
  templateUrl: './board-page.html',
  styleUrl: './board-page.scss',
})
export class BoardPage implements OnDestroy {
  protected readonly store = inject(Store);
  protected readonly shell = inject(Shell);
  /** From the address. */
  readonly id = input.required<string>();

  protected readonly ready = computed(
    () =>
      this.store.dataset()?.id === this.id() && !this.store.connecting() && !this.store.failed(),
  );
  protected readonly name = computed(() => this.store.nameOf(this.id()));
  protected readonly bad = computed(
    () => this.store.insights().filter((i) => i.tone === 'bad').length,
  );
  protected readonly good = computed(
    () => this.store.insights().filter((i) => i.tone === 'good').length,
  );

  constructor() {
    const title = inject(Title);
    effect(() => {
      const id = this.id();
      untracked(() => void this.store.openDataset(id));
    });
    effect(() => title.setTitle(`${this.name()} | Descriptive Dashboard`));
  }

  ngOnDestroy(): void {
    this.store.leave();
  }

  protected rename(event: Event): void {
    this.store.renameBoard((event.target as HTMLInputElement).value);
  }

  protected open(panel: 'insights' | 'actions'): void {
    this.store.panel.set(panel);
    this.store.panelOpen.set(true);
  }
}

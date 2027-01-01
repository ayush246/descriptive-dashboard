import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { ActionStatus } from '../core/model';
import { Store, Tracked } from '../core/store';
import { ActionCard, asText, isLate } from './action-card';
import { Art } from './art';
import { Icon, dataIcon } from './icon';

/** The actions of every dataset, by status. */
@Component({
  selector: 'app-actions',
  imports: [ActionCard, Art, DragDropModule, Icon, MatButtonModule, RouterLink],
  template: `
    <header class="mast head">
      <div>
        <h1>Actions</h1>
        <p>{{ summary() }}</p>
      </div>
      @if (store.allActions().length) {
        <select aria-label="Owner" (change)="owner.set($any($event.target).value)">
          <option value="">Every owner</option>
          @for (o of owners(); track o) {
            <option [value]="o" [selected]="o === owner()">{{ o }}</option>
          }
        </select>
        <button matButton="outlined" type="button" (click)="copy()">
          <app-icon matButtonIcon name="copy" />Copy as text
        </button>
      }
    </header>

    <div class="page">
      @if (store.allActions().length) {
        <div class="columns" cdkDropListGroup>
          @for (c of columns(); track c.status) {
            <section [attr.aria-label]="c.label">
              <h2>
                <span [class]="'dot ' + c.status"></span>{{ c.label }}
                <span class="badge">{{ c.items.length }}</span>
              </h2>
              <div
                class="list"
                cdkDropList
                cdkDropListSortingDisabled
                [cdkDropListData]="c.status"
                (cdkDropListDropped)="drop($event)"
              >
                @for (t of c.items; track t.dataset + t.action.id) {
                  <article class="panel" cdkDrag [cdkDragData]="t">
                    <app-action-card
                      [action]="t.action"
                      [progress]="store.progressOf(t)"
                      (change)="store.changeTracked(t, $event)"
                      (remove)="store.removeTracked(t)"
                    >
                      <a [routerLink]="['/d', t.dataset]"
                        ><app-icon [name]="icon(t.dataset)" />{{ t.name }}</a
                      >
                    </app-action-card>
                  </article>
                } @empty {
                  <p class="none">Drag an action here, or change its status.</p>
                }
              </div>
            </section>
          }
        </div>
      } @else {
        <div class="blank panel">
          <app-art name="tasks" />
          <h2>No actions yet</h2>
          <p>
            Open a board and choose “Add to actions” on an insight. It is then listed here with its
            owner, due date and the number it should move.
          </p>
          <a matButton="filled" routerLink="/">See what needs attention</a>
        </div>
      }
    </div>
  `,
  styleUrl: './actions.scss',
})
export class Actions {
  protected readonly store = inject(Store);
  protected readonly icon = dataIcon;
  protected readonly owner = signal('');

  protected readonly owners = computed(() =>
    [...new Set(this.store.allActions().map((t) => t.action.owner.trim()))].filter(Boolean).sort(),
  );
  private readonly shown = computed(() => {
    // The owner may have just been renamed away.
    const owner = this.owners().includes(this.owner()) ? this.owner() : '';
    return this.store
      .allActions()
      .filter((t) => !owner || t.action.owner.trim() === owner)
      .sort((a, b) => (a.action.due || '9').localeCompare(b.action.due || '9'));
  });
  protected readonly columns = computed(() =>
    (
      [
        { status: 'todo', label: 'To do' },
        { status: 'doing', label: 'In progress' },
        { status: 'done', label: 'Done' },
      ] as { status: ActionStatus; label: string }[]
    ).map((c) => ({ ...c, items: this.shown().filter((t) => t.action.status === c.status) })),
  );
  protected readonly summary = computed(() => {
    const late = this.store.allActions().filter((t) => isLate(t.action)).length;
    return `${this.store.allOpen()} open across all your boards${late ? `, ${late} overdue` : ''}.`;
  });

  protected drop(event: CdkDragDrop<ActionStatus, ActionStatus, Tracked>): void {
    const status = event.container.data;
    if (event.item.data.action.status !== status)
      this.store.changeTracked(event.item.data, { status });
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(asText(this.shown().map((t) => t.action)));
      this.store.notify('Copied.');
    } catch {
      this.store.notify('The browser blocked copying.');
    }
  }
}

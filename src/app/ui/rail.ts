import { Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActionStatus } from '../core/model';
import { Store } from '../core/store';
import { ActionCard } from './action-card';
import { Icon } from './icon';
import { Shell } from './shell';
import { ToneTag } from './tone';

/** What stands out in the data on screen, and what is being done about it. */
@Component({
  selector: 'app-rail',
  imports: [ActionCard, Icon, MatButtonModule, MatTabsModule, MatTooltipModule, ToneTag],
  template: `
    <div class="top">
      <nav mat-tab-nav-bar aria-label="Insights and actions" [tabPanel]="panel">
        <button
          mat-tab-link
          type="button"
          [active]="store.panel() === 'insights'"
          (click)="store.panel.set('insights')"
        >
          Insights {{ store.insights().length }}
        </button>
        <button
          mat-tab-link
          type="button"
          [active]="store.panel() === 'actions'"
          (click)="store.panel.set('actions')"
        >
          Actions {{ store.openActions() }}
        </button>
      </nav>
      <button
        matIconButton
        type="button"
        aria-label="Close panel"
        (click)="store.panelOpen.set(false)"
      >
        <app-icon name="close" />
      </button>
    </div>

    <mat-tab-nav-panel #panel>
      @if (store.panel() === 'insights') {
        @for (i of store.insights(); track i.id) {
          <article>
            <div class="line">
              <app-tone [tone]="i.tone" />
              <button
                matIconButton
                type="button"
                matTooltip="Hide"
                [attr.aria-label]="'Hide: ' + i.title"
                (click)="store.dismiss(i)"
              >
                <app-icon name="close" />
              </button>
            </div>
            <h3>{{ i.title }}</h3>
            <p>{{ i.detail }}</p>
            <div class="next">
              <strong>{{ i.action }}</strong>
              <p>{{ i.why }}</p>
              <div class="row">
                @if (store.isTracked(i)) {
                  <button matButton type="button" (click)="store.panel.set('actions')">
                    <app-icon matButtonIcon name="check" />In your actions
                  </button>
                } @else {
                  <button matButton="outlined" type="button" (click)="store.track(i)">
                    <app-icon matButtonIcon name="plus" />Add to actions
                  </button>
                }
                @if (i.evidence; as spec) {
                  <button matButton type="button" (click)="shell.chart({ spec })">See chart</button>
                }
              </div>
            </div>
          </article>
        } @empty {
          <p class="blank">
            Nothing stands out in this period. Try a longer period or fewer filters.
          </p>
        }
        @if (store.dismissedCount(); as n) {
          <button matButton type="button" (click)="store.dismissed.set([])">
            Show {{ n }} hidden
          </button>
        }
      } @else {
        <form (submit)="$event.preventDefault(); add(title)">
          <input
            #title
            type="text"
            aria-label="New action"
            placeholder="Add an action of your own"
          />
          <button matButton="outlined" type="submit">Add</button>
        </form>
        @for (a of sorted(); track a.id) {
          <article>
            <app-action-card
              [action]="a"
              [progress]="store.progress(a)"
              (change)="store.changeAction(a.id, $event)"
              (remove)="store.removeAction(a)"
            />
          </article>
        } @empty {
          <p class="blank">
            No actions yet. Add one from an insight and you can follow its number as new data comes
            in.
          </p>
        }
      }
    </mat-tab-nav-panel>
  `,
  styleUrl: './rail.scss',
})
export class Rail {
  protected readonly store = inject(Store);
  protected readonly shell = inject(Shell);

  protected readonly sorted = computed(() => {
    const order: Record<ActionStatus, number> = { doing: 0, todo: 1, done: 2 };
    return [...this.store.actions()].sort(
      (a, b) => order[a.status] - order[b.status] || (a.due || '9').localeCompare(b.due || '9'),
    );
  });

  protected add(input: HTMLInputElement): void {
    if (!input.value.trim()) return;
    this.store.addAction(input.value.trim());
    input.value = '';
  }
}

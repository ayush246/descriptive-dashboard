import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActionItem, ActionStatus } from '../core/model';
import { Progress } from '../core/store';
import { Delta } from './delta';
import { Icon } from './icon';

/** One action with everything that can be changed about it. */
@Component({
  selector: 'app-action-card',
  imports: [Delta, Icon, MatButtonModule, MatTooltipModule],
  template: `
    @let a = action();
    <div class="title">
      <h3 [class.done]="a.status === 'done'">{{ a.title }}</h3>
      <button
        matIconButton
        type="button"
        matTooltip="Delete"
        [attr.aria-label]="'Delete action: ' + a.title"
        (click)="remove.emit()"
      >
        <app-icon name="trash" />
      </button>
    </div>
    <ng-content />
    @if (a.why) {
      <p>{{ a.why }}</p>
    }
    @if (progress(); as p) {
      <dl>
        <dt>{{ p.label }}</dt>
        <dd>
          {{ p.before }} <span>when added</span>
          @if (p.now) {
            <app-icon name="next" />{{ p.now }} <span>now</span>
          }
        </dd>
        @if (p.change; as c) {
          <dd><app-delta [change]="c" /></dd>
        }
      </dl>
    }
    <div class="fields">
      <label
        >Status
        <select (change)="change.emit({ status: status($event) })">
          <option value="todo" [selected]="a.status === 'todo'">To do</option>
          <option value="doing" [selected]="a.status === 'doing'">In progress</option>
          <option value="done" [selected]="a.status === 'done'">Done</option>
        </select>
      </label>
      <label
        >Owner
        <input
          type="text"
          placeholder="Nobody yet"
          [value]="a.owner"
          (change)="change.emit({ owner: read($event) })"
        />
      </label>
      <label [class.late]="late()"
        >{{ late() ? 'Overdue' : 'Due' }}
        <input type="date" [value]="a.due" (change)="change.emit({ due: read($event) })" />
      </label>
    </div>
  `,
  styleUrl: './action-card.scss',
})
export class ActionCard {
  readonly action = input.required<ActionItem>();
  readonly progress = input<Progress | null>(null);
  readonly change = output<Partial<ActionItem>>();
  readonly remove = output();

  protected readonly late = computed(() => isLate(this.action()));

  protected read(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected status(event: Event): ActionStatus {
    return this.read(event) as ActionStatus;
  }
}

export function isLate(a: ActionItem): boolean {
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  return a.status !== 'done' && !!a.due && a.due < today.slice(0, 10);
}

/** As plain text, for a message or a document. */
export function asText(actions: ActionItem[]): string {
  const mark: Record<ActionStatus, string> = { todo: '[ ]', doing: '[~]', done: '[x]' };
  return actions
    .map(
      (a) =>
        `${mark[a.status]} ${[a.title, a.owner, a.due && `due ${a.due}`].filter(Boolean).join(' | ')}`,
    )
    .join('\n');
}

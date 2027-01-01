import { Component, input } from '@angular/core';
import { Change } from '../core/format';
import { Icon } from './icon';

/** How a number changed: direction as an icon and a word, colour for good or bad. */
@Component({
  selector: 'app-delta',
  imports: [Icon],
  template: `
    @let c = change();
    <span [class]="'delta ' + c.tone">
      <app-icon [name]="c.direction" />{{
        c.direction === 'flat' ? 'No change' : c.size + ' ' + c.direction
      }}
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      vertical-align: bottom;
    }
    span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
    }
    app-icon {
      font-size: 14px;
    }
  `,
})
export class Delta {
  readonly change = input.required<Change>();
}

import { Component, computed, input } from '@angular/core';
import { hasArt } from './icon';

/** A picture rendered in Blender (see the `blender` folder): one per feed, and some for empty pages. */
@Component({
  selector: 'app-art',
  template: `<img [src]="src()" alt="" width="256" height="256" decoding="async" />`,
  styles: `
    :host {
      display: block;
      flex: none;
      width: 40px;
      height: 40px;
    }
    img {
      display: block;
      width: 100%;
      height: 100%;
    }
  `,
})
export class Art {
  /** A dataset, or `board`, `tasks` or `file`. */
  readonly name = input.required<string>();
  protected readonly src = computed(() => `art/${hasArt(this.name()) ? this.name() : 'file'}.webp`);
}

import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { Router, RouterLink } from '@angular/router';
import { Hub } from '../core/hub';
import { Spot } from '../core/places';
import { Store } from '../core/store';
import { Delta } from './delta';
import type { GlobeScene } from './globe-scene';
import { hideTip, placeTip } from './tooltip';

const LISTED = 4;

/** Feeds with places, on a globe. The list next to it says the same without needing the globe. */
@Component({
  selector: 'app-globe',
  imports: [Delta, MatButtonModule, MatButtonToggleModule, RouterLink],
  template: `
    <div class="globe" #box>
      <img src="art/globe.webp" alt="" width="720" height="720" [class.off]="drawn()" />
      <canvas
        #canvas
        role="img"
        [attr.aria-label]="label()"
        [class.on]="drawn()"
        [class.over]="over()"
        (pointerdown)="press($event)"
        (pointermove)="move($event)"
        (pointerup)="release($event)"
        (pointercancel)="held = undefined"
        (pointerleave)="leave()"
      ></canvas>
    </div>
    <div class="text">
      <header>
        <h2 id="places">Around the world</h2>
        <mat-button-toggle-group
          aria-label="Numbers to show on the globe"
          hideSingleSelectionIndicator
          [value]="id()"
          (change)="chosen.set($event.value)"
        >
          @for (l of layers; track l.id) {
            <mat-button-toggle [value]="l.id">{{ l.name }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
      </header>
      <div class="list">
        @if (layer(); as l) {
          <p>{{ l.title }}. {{ l.by === 'size' ? 'Larger' : 'Lighter' }} circles are higher.</p>
          <ol>
            @for (s of top(); track $index) {
              <li>
                <a
                  [routerLink]="['/d', id()]"
                  (click)="arrive($event, s)"
                  (focus)="point(s)"
                  (mouseenter)="point(s)"
                >
                  <span class="name">{{ s.name }}</span>
                  <span class="value">{{ s.text }}</span>
                  <span class="note">
                    @if (s.change; as c) {
                      <app-delta [change]="c" />
                    } @else {
                      {{ s.note }}
                    }
                  </span>
                </a>
              </li>
            } @empty {
              <li class="none">Nothing in this period.</li>
            }
          </ol>
          @if (l.spots.length > top().length) {
            <p>and {{ l.spots.length - top().length }} more on the globe</p>
          }
        } @else if (failed()) {
          <p>The source did not answer, so there is nothing to show here yet.</p>
          <button matButton="outlined" type="button" (click)="hub.retry(id())">Try again</button>
        } @else {
          <p>Fetching the data…</p>
        }
      </div>
    </div>
  `,
  styleUrl: './globe.scss',
})
export class Globe {
  protected readonly hub = inject(Hub);
  protected readonly store = inject(Store);
  private readonly router = inject(Router);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');

  protected readonly layers = [
    { id: 'feed-quakes', name: 'Earthquakes' },
    { id: 'feed-air', name: 'Air' },
    { id: 'feed-weather', name: 'Weather' },
  ];
  protected readonly chosen = signal('');
  /** Until something is chosen, the first one that has data. */
  protected readonly id = computed(
    () =>
      this.chosen() ||
      (this.layers.find((l) => this.hub.layer(l.id)?.spots.length) ?? this.layers[0]).id,
  );
  protected readonly layer = computed(() => this.hub.layer(this.id()));
  protected readonly top = computed(() => this.layer()?.spots.slice(0, LISTED) ?? []);
  protected readonly failed = computed(() => this.hub.preview(this.id()).state === 'failed');
  protected readonly label = computed(() => {
    const layer = this.layer();
    return layer
      ? `Globe with ${layer.spots.length} places. ${layer.title}, highest in ${layer.spots[0]?.name ?? 'none'}.`
      : 'Globe, waiting for data';
  });

  private readonly scene = signal<GlobeScene | null>(null);
  protected readonly drawn = computed(() => !!this.scene());
  protected readonly over = signal(false);
  protected held?: { x: number; y: number; moved: boolean };

  constructor() {
    const destroy = inject(DestroyRef);
    let gone = false;
    destroy.onDestroy(() => {
      gone = true;
      hideTip(this);
      this.scene()?.dispose();
    });

    afterNextRender(() => {
      const start = async () => {
        try {
          const { GlobeScene } = await import('./globe-scene');
          if (gone) return;
          const canvas = this.canvas().nativeElement;
          const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
          const scene = await GlobeScene.create(canvas, calm);
          if (gone) return scene.dispose();
          canvas.addEventListener('webglcontextlost', () => this.scene.set(null));
          this.scene.set(scene);
        } catch {
          // No WebGL, or the model did not load. The picture and the list are still there.
        }
      };
      // Everything else on the page comes first.
      if ('requestIdleCallback' in window)
        requestIdleCallback(() => void start(), { timeout: 2500 });
      else setTimeout(() => void start(), 600);
    });

    effect((onCleanup) => {
      const scene = this.scene();
      if (!scene) return;
      const box = this.box().nativeElement;
      const observer = new ResizeObserver(() => scene.resize(box.clientWidth));
      observer.observe(box);
      onCleanup(() => observer.disconnect());
    });
    effect(() => {
      const scene = this.scene();
      const layer = this.layer();
      scene?.show(layer);
      scene?.focus(layer?.spots[0] ?? null);
    });
  }

  protected point(spot: Spot): void {
    this.scene()?.focus(spot);
  }

  protected press(event: PointerEvent): void {
    this.held = { x: event.clientX, y: event.clientY, moved: false };
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
  }

  protected move(event: PointerEvent): void {
    const scene = this.scene();
    if (!scene) return;
    const { clientX: x, clientY: y } = event;
    if (this.held) {
      const [dx, dy] = [x - this.held.x, y - this.held.y];
      if (!this.held.moved && Math.hypot(dx, dy) < 4) return;
      this.held = { x, y, moved: true };
      hideTip(this);
      // On a touch screen, up and down scrolls the page.
      return scene.drag(dx, event.pointerType === 'touch' ? 0 : dy);
    }
    this.hover(scene, x, y);
  }

  private hover(scene: GlobeScene, x: number, y: number): Spot | null {
    const spot = scene.spotAt(x, y);
    this.over.set(!!spot);
    if (!spot) {
      hideTip(this);
      return null;
    }
    const at = scene.screenPosition(spot);
    placeTip(this, at.x, at.y, {
      title: spot.name,
      rows: [
        { colour: scene.colourOf(spot), value: spot.text, name: spot.note },
        ...(spot.change && spot.change.direction !== 'flat'
          ? [
              {
                value: `${spot.change.size} ${spot.change.direction}`,
                name: 'on the period before',
              },
            ]
          : []),
      ],
    });
    return spot;
  }

  protected release(event: PointerEvent): void {
    const click = this.held && !this.held.moved;
    this.held = undefined;
    const scene = this.scene();
    if (!click || !scene) return;
    const spot = this.hover(scene, event.clientX, event.clientY);
    // The first tap shows what it is. There is no pointer to hover with.
    if (spot && event.pointerType !== 'touch') this.open(spot);
  }

  protected leave(): void {
    if (this.held) return;
    this.over.set(false);
    hideTip(this);
  }

  protected arrive(event: MouseEvent, spot: Spot): void {
    // A new tab opens the board without the filter.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    this.store.arriveWith(spot.filter);
  }

  private open(spot: Spot): void {
    this.store.arriveWith(spot.filter);
    void this.router.navigate(['/d', this.id()]);
  }
}

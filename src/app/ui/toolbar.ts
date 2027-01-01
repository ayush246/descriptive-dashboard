import { Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatSelectModule } from '@angular/material/select';
import { dayToIso, formatDay, formatTime, isoToDay } from '../core/format';
import { Preset } from '../core/model';
import { dimensions, fieldLabel } from '../core/query';
import { LIVE_PRESETS, PRESETS, Store } from '../core/store';

/** The one row of filters. It applies to the summary, every chart and the insights. */
@Component({
  selector: 'app-toolbar',
  imports: [MatButtonModule, MatButtonToggleModule, MatSelectModule],
  template: `
    @if (store.range(); as range) {
      <mat-button-toggle-group
        aria-label="Period"
        hideSingleSelectionIndicator
        [value]="store.preset()"
        (change)="setPreset($event.value)"
      >
        @for (p of presets(); track p.id) {
          <mat-button-toggle [value]="p.id" [aria-label]="p.label">{{ p.short }}</mat-button-toggle>
        }
      </mat-button-toggle-group>
      @if (store.preset() === 'custom') {
        <input
          type="date"
          aria-label="From"
          [value]="iso(range.from)"
          [min]="iso(ds().minDay)"
          [max]="iso(range.to)"
          (change)="setDate('from', $event)"
        />
        <input
          type="date"
          aria-label="To"
          [value]="iso(range.to)"
          [min]="iso(range.from)"
          [max]="iso(ds().maxDay)"
          (change)="setDate('to', $event)"
        />
      }
    }
    @for (g of groups(); track g.field) {
      <mat-select
        multiple
        class="pick"
        panelWidth="240"
        [class.on]="chosen(g.field).length"
        [aria-label]="g.label"
        [placeholder]="g.label"
        [value]="chosen(g.field)"
        (selectionChange)="store.setFilter(g.field, $event.value)"
      >
        <mat-select-trigger>{{ g.label }}: {{ chosen(g.field).join(', ') }}</mat-select-trigger>
        @for (v of g.values; track v) {
          <mat-option [value]="v">{{ v }}</mat-option>
        }
      </mat-select>
    }
    @if (store.filters().length) {
      <button matButton type="button" (click)="store.filters.set([])">Clear filters</button>
    }
    <p>{{ period() }}</p>
  `,
  styleUrl: './toolbar.scss',
})
export class Toolbar {
  protected readonly store = inject(Store);
  protected readonly presets = computed(() => (this.ds().live ? LIVE_PRESETS : PRESETS));
  protected readonly iso = dayToIso;
  protected readonly ds = computed(() => this.store.dataset()!);
  protected readonly groups = computed(() =>
    dimensions(this.ds()).map((field) => ({
      field,
      label: fieldLabel(this.ds(), field),
      values: this.ds().categories[field].dict,
    })),
  );
  protected readonly period = computed(() => {
    const context = this.store.context()!;
    if (!context.range) return '';
    if (context.ds.live) {
      const { from, to } = context.range;
      const shown = `${formatTime(from)} to ${formatTime(to + 1)}`;
      if (context.previous) return `${shown}, compared with the same length of time before.`;
      return this.store.preset() === 'all'
        ? shown
        : `${shown}. A comparison appears once twice this period has been received.`;
    }
    const span = (r: { from: number; to: number }) =>
      `${formatDay(r.from, true)} to ${formatDay(r.to, true)}`;
    return context.previous
      ? `${span(context.range)}, compared with ${span(context.previous)}.`
      : `${span(context.range)}. No earlier period to compare with.`;
  });

  protected chosen(field: string): string[] {
    return this.store.filters().find((f) => f.field === field)?.values ?? [];
  }

  protected setPreset(preset: Preset): void {
    if (preset === 'custom') this.store.custom.set(this.store.range()!);
    this.store.preset.set(preset);
  }

  protected setDate(side: 'from' | 'to', event: Event): void {
    const input = event.target as HTMLInputElement;
    const day = isoToDay(input.value);
    const range = { ...this.store.custom(), [side]: day };
    // Typed dates can ignore min and max, so check them again here.
    if (
      Number.isNaN(day) ||
      range.from > range.to ||
      day < this.ds().minDay ||
      day > this.ds().maxDay
    ) {
      input.value = dayToIso(this.store.custom()[side]);
      return;
    }
    this.store.custom.set(range);
  }
}

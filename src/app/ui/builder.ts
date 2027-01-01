import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ask, examples, titleFor } from '../core/ask';
import { WidgetSpec, WidgetType } from '../core/model';
import { dimensions, fieldLabel, hasDenominator } from '../core/query';
import { Draft, Store } from '../core/store';
import { Icon, IconName } from './icon';
import { WidgetView } from './widget-view';

@Component({
  selector: 'app-builder',
  imports: [
    Icon,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    WidgetView,
  ],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <h2 mat-dialog-title>{{ draft().widgetId ? 'Edit chart' : 'New chart' }}</h2>
      <mat-dialog-content>
        <div class="fields">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Describe it</mat-label>
            <input
              matInput
              type="text"
              cdkFocusInitial
              [value]="draft().question ?? ''"
              [placeholder]="samples()[0] ?? ''"
              (input)="describe($event)"
            />
            @if (draft().question && draft().understood === false) {
              <mat-hint
                >No column or value matched that. Try “{{
                  samples()[1] ?? samples()[0]
                }}”.</mat-hint
              >
            }
          </mat-form-field>

          <fieldset>
            <legend>Show as</legend>
            <div class="types">
              @for (t of types; track t.id) {
                <label
                  ><input
                    type="radio"
                    name="type"
                    [value]="t.id"
                    [checked]="spec().type === t.id"
                    (change)="set({ type: t.id })"
                  /><app-icon [name]="t.icon" />{{ t.label }}</label
                >
              }
            </div>
          </fieldset>

          @if (spec().type === 'note') {
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Text</mat-label>
              <textarea
                matInput
                rows="5"
                [value]="spec().text ?? ''"
                (input)="set({ text: read($event) })"
              ></textarea>
            </mat-form-field>
          } @else {
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Measure</mat-label>
              <mat-select [value]="spec().measure" (valueChange)="set({ measure: $event })">
                @for (m of measures(); track m.id) {
                  <mat-option [value]="m.id">{{ m.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            @if (uses().by) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic">
                <mat-label>For each</mat-label>
                <mat-select
                  [value]="spec().by ?? dims()[0].name"
                  (valueChange)="set({ by: $event })"
                >
                  @for (d of dims(); track d.name) {
                    <mat-option [value]="d.name">{{ d.label }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            @if (uses().split) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ spec().type === 'heatmap' ? 'Across' : 'Split by' }}</mat-label>
                <mat-select
                  [value]="spec().split ?? ''"
                  (valueChange)="set({ split: $event || undefined })"
                >
                  @if (spec().type !== 'heatmap') {
                    <mat-option value="">Nothing</mat-option>
                  }
                  @for (d of splits(); track d.name) {
                    <mat-option [value]="d.name">{{ d.label }}</mat-option>
                  }
                </mat-select>
                @if (stackNote()) {
                  <mat-hint
                    >Averages and ratios cannot be stacked, so this is drawn as lines.</mat-hint
                  >
                }
              </mat-form-field>
            }
            @for (f of spec().filters ?? []; track f.field) {
              <p class="only">
                Only {{ f.values.join(', ') }}
                <button
                  matIconButton
                  type="button"
                  [attr.aria-label]="'Remove filter ' + f.values.join(', ')"
                  (click)="dropFilter(f.field)"
                >
                  <app-icon name="close" />
                </button>
              </p>
            }
          }
          <mat-form-field appearance="outline" subscriptSizing="dynamic" floatLabel="always">
            <mat-label>Title</mat-label>
            <input
              matInput
              type="text"
              [value]="spec().title"
              [placeholder]="autoTitle()"
              (input)="set({ title: read($event) }, false)"
            />
          </mat-form-field>
        </div>

        <div class="preview" [class.small]="spec().type === 'kpi' || spec().type === 'note'">
          <h3>{{ spec().title || autoTitle() }}</h3>
          <div><app-widget-view [spec]="spec()" [interactive]="false" /></div>
        </div>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" mat-dialog-close>Cancel</button>
        <button matButton="filled" type="submit">
          {{ draft().widgetId ? 'Save' : 'Add to ' + store.board().name }}
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styleUrl: './builder.scss',
})
export class Builder {
  protected readonly store = inject(Store);
  private readonly dialog = inject<MatDialogRef<Builder>>(MatDialogRef);

  protected readonly types: { id: WidgetType; label: string; icon: IconName }[] = [
    { id: 'kpi', label: 'Number', icon: 'hash' },
    { id: 'line', label: 'Trend', icon: 'trend' },
    { id: 'bar', label: 'Ranking', icon: 'bars' },
    { id: 'drivers', label: 'Why it moved', icon: 'drivers' },
    { id: 'stacked', label: 'Mix over time', icon: 'stack' },
    { id: 'heatmap', label: 'Heatmap', icon: 'heat' },
    { id: 'table', label: 'Table', icon: 'table' },
    { id: 'note', label: 'Note', icon: 'note' },
  ];

  protected readonly draft = signal(inject<Draft>(MAT_DIALOG_DATA));
  protected readonly spec = computed(() => this.draft().spec);
  protected readonly measures = computed(() =>
    this.store.measures().filter((m) => !m.hidden || m.id === this.spec().measure),
  );
  protected readonly dims = computed(() => {
    const ds = this.store.dataset()!;
    return dimensions(ds).map((name) => ({ name, label: fieldLabel(ds, name) }));
  });
  protected readonly splits = computed(() =>
    this.spec().type === 'heatmap'
      ? this.dims().filter((d) => d.name !== (this.spec().by ?? this.dims()[0]?.name))
      : this.dims(),
  );
  protected readonly uses = computed(() => {
    const type = this.spec().type;
    const any = this.dims().length > 0;
    return {
      by: any && ['bar', 'drivers', 'table', 'heatmap'].includes(type),
      split: any && ['line', 'stacked', 'heatmap'].includes(type),
    };
  });
  protected readonly stackNote = computed(() => {
    const m = this.measures().find((x) => x.id === this.spec().measure);
    return this.spec().type === 'stacked' && !!m && hasDenominator(m);
  });
  protected readonly autoTitle = computed(() =>
    titleFor(this.clean(this.spec()), this.store.dataset()!, this.store.measures()),
  );
  protected readonly samples = computed(() =>
    examples(this.store.dataset()!, this.store.measures()),
  );

  protected read(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  /** Changing what is shown makes an earlier title wrong, so it goes back to the automatic one. */
  protected set(change: Partial<WidgetSpec>, retitle = true): void {
    this.draft.update((d) => ({
      ...d,
      spec: this.clean({ ...d.spec, ...(retitle && !change.text ? { title: '' } : {}), ...change }),
    }));
  }

  protected describe(event: Event): void {
    const question = this.read(event);
    const answer = ask(question, this.store.dataset()!, this.store.measures());
    this.draft.update((d) => ({
      ...d,
      question,
      understood: answer.understood,
      spec: answer.understood ? { ...answer.spec, title: '' } : d.spec,
    }));
  }

  protected dropFilter(field: string): void {
    this.set({ filters: this.spec().filters?.filter((f) => f.field !== field) });
  }

  /** Fills in the columns that the chosen chart needs and drops the ones it does not. */
  private clean(spec: WidgetSpec): WidgetSpec {
    const names = dimensions(this.store.dataset()!);
    const timed = spec.type === 'line' || spec.type === 'stacked';
    const single = spec.type === 'kpi' || spec.type === 'note';
    const by = timed || single ? undefined : (spec.by ?? names[0]);
    let split = timed || spec.type === 'heatmap' ? spec.split : undefined;
    if (spec.type === 'stacked') split ??= names[0];
    if (spec.type === 'heatmap' && (!split || split === by)) split = names.find((n) => n !== by);
    return { ...spec, by, split };
  }

  protected save(): void {
    this.store.saveDraft(this.clean(this.spec()), this.draft().widgetId);
    this.dialog.close();
  }
}

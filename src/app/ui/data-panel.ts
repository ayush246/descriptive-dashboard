import { Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { formatDay, formatTime } from '../core/format';
import { Measure } from '../core/model';
import { fieldLabel } from '../core/query';
import { Store } from '../core/store';
import { Icon } from './icon';

/** What was read from the data, and how its numbers are calculated and judged. */
@Component({
  selector: 'app-data-panel',
  imports: [
    Icon,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatRadioModule,
    MatSelectModule,
  ],
  template: `
    <h2 mat-dialog-title>Data and measures</h2>
    <mat-dialog-content>
      <h3>What was read from {{ ds().name }}</h3>
      <p>{{ summary() }}</p>
      @if (ignored().length) {
        <p>Not used, because nearly every value is different: {{ ignored().join(', ') }}.</p>
      }

      <h3>Measures</h3>
      <p>
        “Better when” decides what counts as good or bad news. The main measure leads the summary.
      </p>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Main</th>
              <th scope="col">Use</th>
              <th scope="col">Name</th>
              <th scope="col">Calculation</th>
              <th scope="col">Better when</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            @for (m of store.measures(); track m.id; let first = $first) {
              <tr>
                <td>
                  <mat-radio-button
                    name="main"
                    [value]="m.id"
                    [checked]="first"
                    [aria-label]="m.label + ' is the main measure'"
                    (change)="store.makeMain(m.id)"
                  />
                </td>
                <td>
                  <mat-checkbox
                    [checked]="!m.hidden"
                    [disabled]="first"
                    [aria-label]="'Use ' + m.label"
                    (change)="store.changeMeasure(m.id, { hidden: !m.hidden })"
                  />
                </td>
                <td>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <input
                      matInput
                      type="text"
                      [value]="m.label"
                      [attr.aria-label]="'Name of ' + m.label"
                      (change)="rename(m, $event)"
                    />
                  </mat-form-field>
                </td>
                <td>
                  @if (m.kind === 'sum' || m.kind === 'avg') {
                    <mat-form-field appearance="outline" subscriptSizing="dynamic">
                      <mat-select
                        [aria-label]="'Calculation of ' + m.label"
                        [value]="m.kind"
                        (valueChange)="store.changeMeasure(m.id, { kind: $event })"
                      >
                        <mat-option value="sum">Total</mat-option>
                        <mat-option value="avg">Average</mat-option>
                      </mat-select>
                    </mat-form-field>
                  } @else {
                    <span class="muted">{{ formula(m) }}</span>
                  }
                </td>
                <td>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-select
                      [aria-label]="m.label + ' is better when'"
                      [value]="m.better"
                      (valueChange)="store.changeMeasure(m.id, { better: $event })"
                    >
                      <mat-option value="up">Higher</mat-option>
                      <mat-option value="down">Lower</mat-option>
                      <mat-option value="neutral">Neither</mat-option>
                    </mat-select>
                  </mat-form-field>
                </td>
                <td>
                  @if (m.kind === 'ratio' && !first) {
                    <button
                      matIconButton
                      type="button"
                      [attr.aria-label]="'Delete ' + m.label"
                      (click)="store.removeMeasure(m.id)"
                    >
                      <app-icon name="trash" />
                    </button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (numbers().length > 1) {
        <h3>New ratio</h3>
        <form
          (submit)="
            $event.preventDefault();
            addRatio(name.value, top.value, bottom.value, percent.checked);
            name.value = ''
          "
        >
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Name</mat-label>
            <input matInput #name type="text" placeholder="e.g. Cost per order" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Total of</mat-label>
            <mat-select #top [value]="numbers()[0].name">
              @for (n of numbers(); track n.name) {
                <mat-option [value]="n.name">{{ n.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Divided by</mat-label>
            <mat-select #bottom [value]="numbers()[1].name">
              @for (n of numbers(); track n.name) {
                <mat-option [value]="n.name">{{ n.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-checkbox #percent>As a percentage</mat-checkbox>
          <button matButton="outlined" type="submit">Add ratio</button>
        </form>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton="filled" type="button" mat-dialog-close>Done</button>
    </mat-dialog-actions>
  `,
  styleUrl: './data-panel.scss',
})
export class DataPanel {
  protected readonly store = inject(Store);

  protected readonly ds = computed(() => this.store.dataset()!);
  protected readonly numbers = computed(() => this.ds().fields.filter((f) => f.type === 'number'));
  protected readonly ignored = computed(() =>
    this.ds()
      .fields.filter((f) => f.type === 'text')
      .map((f) => f.label),
  );
  protected readonly summary = computed(() => {
    const ds = this.ds();
    const groups = ds.fields.filter((f) => f.type === 'category').map((f) => f.label);
    if (ds.live)
      return `${ds.rowCount.toLocaleString('en-US')} events since ${formatTime(ds.minDay)}. Up to 30 minutes are kept in memory, and none are saved. Can be split by ${groups.join(', ')}.`;
    const dates = ds.dateField
      ? `Dates from “${fieldLabel(ds, ds.dateField)}”, ${formatDay(ds.minDay, true)} to ${formatDay(ds.maxDay, true)}.`
      : 'No date column was found, so there are no trends or comparisons.';
    return `${ds.rowCount.toLocaleString('en-US')} rows. ${dates} ${groups.length ? `Can be split by ${groups.join(', ')}.` : ''}`;
  });

  protected rename(m: Measure, event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.value.trim()) this.store.changeMeasure(m.id, { label: input.value.trim() });
    else input.value = m.label;
  }

  protected formula(m: Measure): string {
    return m.kind === 'count'
      ? 'Number of rows'
      : `${fieldLabel(this.ds(), m.field)} ÷ ${fieldLabel(this.ds(), m.per)}`;
  }

  protected addRatio(name: string, field: string, per: string, percent: boolean): void {
    if (name.trim()) this.store.addRatio(name.trim(), field, per, percent);
  }
}

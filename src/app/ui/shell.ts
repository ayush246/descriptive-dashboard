import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Widget, WidgetSpec } from '../core/model';
import { Draft, Store } from '../core/store';

/** Opens what lies over the page. Each dialog is downloaded when it is first used. */
@Injectable({ providedIn: 'root' })
export class Shell {
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly store = inject(Store);

  async chart(draft: Draft): Promise<void> {
    const { Builder } = await import('./builder');
    this.dialog.open(Builder, { data: draft, width: '940px', maxWidth: '96vw' });
  }

  /** An empty draft of the kind that fits the data. */
  newChart(): Promise<void> {
    const type: WidgetSpec['type'] = this.store.dataset()!.dateField ? 'line' : 'bar';
    return this.chart({ spec: { type, title: '', measure: this.store.measures()[0].id } });
  }

  async measures(): Promise<void> {
    const { DataPanel } = await import('./data-panel');
    this.dialog.open(DataPanel, { width: '860px', maxWidth: '96vw' });
  }

  async focus(widget: Widget): Promise<void> {
    const { Focus } = await import('./focus');
    this.dialog.open(Focus, {
      data: widget,
      width: '1180px',
      maxWidth: '96vw',
      height: '86vh',
      autoFocus: 'dialog',
    });
  }

  async command(): Promise<void> {
    if (this.dialog.openDialogs.length) return;
    const { Command } = await import('./command');
    if (this.dialog.openDialogs.length) return;
    this.dialog.open(Command, {
      width: '640px',
      maxWidth: '96vw',
      position: { top: '10vh' },
      ariaLabel: 'Search and commands',
    });
  }

  pickFile(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.tsv,.txt,.json,.xlsx';
    input.onchange = () => void this.importFile(input.files?.[0]);
    input.click();
  }

  async importFile(file?: File): Promise<void> {
    if (!file) return;
    const result = await this.store.importFile(file);
    if ('error' in result) this.store.notify(result.error);
    else {
      this.dialog.closeAll();
      await this.router.navigate(['/d', result.id]);
    }
  }
}

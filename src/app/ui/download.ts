import { Context, compute } from '../core/compute';
import { WidgetSpec } from '../core/model';

/** Saves the numbers behind a chart as a CSV file. */
export async function download(spec: WidgetSpec, context: Context): Promise<void> {
  const { table } = compute(spec, context);
  const { default: Papa } = await import('papaparse');
  const csv = Papa.unparse([table.columns, ...table.rows]);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv' }));
  link.download = `${spec.title.replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

import { buildDataset, Cell } from './dataset';
import { Dataset } from './model';

const MAX_ROWS = 500_000;

/** Like `readFile`, but in the background, so that the page keeps working. */
export function readInBackground(file: File): Promise<Dataset> {
  const language = typeof navigator === 'undefined' ? '' : navigator.language;
  if (typeof Worker === 'undefined') return readFile(file, language);
  return new Promise<Dataset>((resolve, reject) => {
    const worker = new Worker(new URL('./import.worker', import.meta.url), { type: 'module' });
    const finish = (then: () => void) => {
      worker.terminate();
      then();
    };
    worker.onmessage = ({ data }: MessageEvent<{ dataset?: Dataset; error?: string }>) =>
      finish(() => (data.dataset ? resolve(data.dataset) : reject(new Error(data.error))));
    // The worker itself failed, as when the file is too large for the memory it gets.
    worker.onerror = () =>
      finish(() => reject(new Error('That file could not be read. It may be too large.')));
    worker.postMessage({ file, language });
  });
}

/** Reads CSV, TSV, JSON or Excel. Throws an Error whose message can be shown as it is. */
export async function readFile(file: File, language: string): Promise<Dataset> {
  const [header, ...rows] = await readTable(file);
  if (!header || !rows.length)
    throw new Error('That file has no data rows. The first row should hold the column names.');
  if (rows.length > MAX_ROWS) {
    throw new Error(
      `That file has ${rows.length.toLocaleString('en-US')} rows. The limit is ${MAX_ROWS.toLocaleString('en-US')}.`,
    );
  }
  const ds = buildDataset(
    file.name.replace(/\.[^.]+$/, ''),
    header.map((h) => String(h ?? '')),
    rows,
    language === 'en-US',
  );
  if (!ds.rowCount) throw new Error('Every row in that file is empty.');
  return ds;
}

async function readTable(file: File): Promise<Cell[][]> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'xls')
    throw new Error('Old .xls files cannot be read. Save the file as .xlsx or .csv and try again.');
  if (extension === 'xlsx') {
    const { readSheet } = await import('read-excel-file/browser');
    try {
      return (await readSheet(file)) as Cell[][];
    } catch {
      throw new Error('That Excel file could not be read. Save it again as .xlsx, or as .csv.');
    }
  }
  const text = await file.text();
  if (extension === 'json') return fromJson(text);
  const { default: Papa } = await import('papaparse');
  return Papa.parse<string[]>(text.trim(), { skipEmptyLines: 'greedy' }).data;
}

export function fromJson(text: string): Cell[][] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That JSON file has a syntax error.');
  }
  const list = Array.isArray(data) ? data : Object.values(data ?? {}).find(Array.isArray);
  const records = (list ?? []).filter(
    (r): r is Record<string, Cell> => !!r && typeof r === 'object' && !Array.isArray(r),
  );
  if (!records.length)
    throw new Error(
      'That JSON file needs to hold a list of records, such as [{"region": "North", "sales": 10}].',
    );
  const header = [...new Set(records.flatMap((r) => Object.keys(r)))];
  return [
    header,
    ...records.map((r) =>
      header.map((h) => (r[h] && typeof r[h] === 'object' ? JSON.stringify(r[h]) : r[h])),
    ),
  ];
}

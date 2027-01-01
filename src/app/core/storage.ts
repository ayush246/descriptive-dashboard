import { Dataset } from './model';

/** Datasets can outgrow localStorage, so they live in IndexedDB. Nothing is sent anywhere. */
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('descriptive-dashboard', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('datasets', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('datasets', mode);
      const request = work(tx.objectStore('datasets'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const saveDataset = (ds: Dataset) => run('readwrite', (s) => s.put(ds));
export const loadDataset = (id: string) => run<Dataset | undefined>('readonly', (s) => s.get(id));
export const deleteDataset = (id: string) => run('readwrite', (s) => s.delete(id));

export function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or blocked. The app still works, it just will not remember.
  }
}

export function removeJson(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Same as above.
  }
}

/** Everything stored under keys that start with `prefix`, by the rest of the key. */
export function readAll<T>(prefix: string): Record<string, T> {
  const found: Record<string, T> = {};
  try {
    for (const key of Object.keys(localStorage)) {
      const value = key.startsWith(prefix) ? readJson<T>(key) : null;
      if (value) found[key.slice(prefix.length)] = value;
    }
  } catch {
    // Storage is blocked, so there is nothing to find.
  }
  return found;
}

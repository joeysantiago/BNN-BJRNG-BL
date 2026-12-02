const DB = 'thakurg-tracker';
const STORE = 'kv';

/** Used when the browser has no IndexedDB (or blocks it): the data lasts until the page is closed. */
const memory = new Map<string, unknown>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Reads what Tracker kept on this device under a key; null when there is nothing (or the store cannot be read). */
export async function trackerLoad<T>(key: string): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T | null>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return (memory.get(key) as T | undefined) ?? null;
  }
}

/** Keeps a value on this device (IndexedDB holds far more than localStorage, so a whole SMS inbox fits). */
export async function trackerSave(key: string, value: unknown): Promise<void> {
  memory.set(key, value);
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Kept in memory only.
  }
}

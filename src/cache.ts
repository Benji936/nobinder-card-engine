// Minimal IndexedDB result cache. Keys embed the data version, so an update never serves stale results.
const open = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open("nobinder-card-engine", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("results");
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

export async function idbGet<T = any>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((res, rej) => { const r = db.transaction("results").objectStore("results").get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export async function idbPut(key: string, value: unknown) {
  const db = await open();
  return new Promise<void>((res, rej) => { const t = db.transaction("results", "readwrite"); t.objectStore("results").put(value, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

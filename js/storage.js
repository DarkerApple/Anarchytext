// Persistence: IndexedDB when available (plenty of room for images),
// falling back to localStorage, and finally to memory only.
const DB_NAME = 'anarchytext';
const DB_VERSION = 1;
const LS_KEY = 'anarchytext:db';
const LS_MEDIA = 'anarchytext:media';

let idb = null;
export let backend = 'memory';

function openIdb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB blocked'));
    setTimeout(() => reject(new Error('indexedDB timeout')), 4000);
  });
}

const tx = (store, mode, fn) => new Promise((resolve, reject) => {
  const t = idb.transaction(store, mode);
  const s = t.objectStore(store);
  let result;
  Promise.resolve(fn(s)).then((r) => { result = r; });
  t.oncomplete = () => resolve(result);
  t.onerror = () => reject(t.error);
  t.onabort = () => reject(t.error);
});

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function loadAll() {
  try {
    idb = await openIdb();
    backend = 'indexeddb';
    const db = await tx('kv', 'readonly', (s) => reqP(s.get('db')));
    const media = new Map();
    await tx('media', 'readonly', (s) => new Promise((res, rej) => {
      const r = s.openCursor();
      r.onsuccess = () => {
        const c = r.result;
        if (c) { media.set(c.key, c.value); c.continue(); } else res();
      };
      r.onerror = () => rej(r.error);
    }));
    return { db: db || null, media };
  } catch (e) {
    idb = null;
    try {
      const raw = localStorage.getItem(LS_KEY);
      const m = JSON.parse(localStorage.getItem(LS_MEDIA) || '{}');
      backend = 'localstorage';
      return { db: raw ? JSON.parse(raw) : null, media: new Map(Object.entries(m)) };
    } catch {
      backend = 'memory';
      return { db: null, media: new Map() };
    }
  }
}

export async function saveDb(db) {
  if (backend === 'indexeddb') {
    await tx('kv', 'readwrite', (s) => { s.put(db, 'db'); });
  } else if (backend === 'localstorage') {
    localStorage.setItem(LS_KEY, JSON.stringify(db));
  }
}

export async function putMedia(id, value, all) {
  if (backend === 'indexeddb') await tx('media', 'readwrite', (s) => { s.put(value, id); });
  else if (backend === 'localstorage') localStorage.setItem(LS_MEDIA, JSON.stringify(Object.fromEntries(all)));
}

export async function deleteMedia(ids, all) {
  if (!ids.length) return;
  if (backend === 'indexeddb') await tx('media', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); });
  else if (backend === 'localstorage') localStorage.setItem(LS_MEDIA, JSON.stringify(Object.fromEntries(all)));
}

export async function clearAll() {
  if (backend === 'indexeddb') {
    await tx('kv', 'readwrite', (s) => { s.clear(); });
    await tx('media', 'readwrite', (s) => { s.clear(); });
  }
  try { localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_MEDIA); } catch { /* ignore */ }
}

export async function readDbOnly() {
  if (backend === 'indexeddb') return tx('kv', 'readonly', (s) => reqP(s.get('db')));
  if (backend === 'localstorage') { const raw = localStorage.getItem(LS_KEY); return raw ? JSON.parse(raw) : null; }
  return null;
}

export async function readMissingMedia(known) {
  if (backend !== 'indexeddb') return new Map();
  const out = new Map();
  await tx('media', 'readonly', (s) => new Promise((res, rej) => {
    const r = s.openCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (c) { if (!known.has(c.key)) out.set(c.key, c.value); c.continue(); } else res();
    };
    r.onerror = () => rej(r.error);
  }));
  return out;
}

export async function estimateUsage() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch { /* ignore */ }
  return null;
}

export async function requestPersistence() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* ignore */ }
  return false;
}

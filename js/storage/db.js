// Small promise wrapper over IndexedDB: tasks, notes, alarms, and a key-value store.
const STORES = ['tasks', 'notes', 'alarms', 'kv'];
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('talos', 1);
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        request.result.createObjectStore(name, name === 'kv' ? undefined : { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

const changed = (store) => dispatchEvent(new CustomEvent('talos:data', { detail: store }));

export const all = (store) => run(store, 'readonly', (s) => s.getAll());
export async function put(store, value) {
  const id = await run(store, 'readwrite', (s) => s.put(value));
  changed(store);
  return id;
}
export async function remove(store, id) {
  await run(store, 'readwrite', (s) => s.delete(id));
  changed(store);
}
export const get = (key) => run('kv', 'readonly', (s) => s.get(key));
export async function set(key, value) {
  await run('kv', 'readwrite', (s) => s.put(value, key));
  changed('kv');
}
export async function wipe() {
  for (const store of STORES) await run(store, 'readwrite', (s) => s.clear());
  changed('all');
}

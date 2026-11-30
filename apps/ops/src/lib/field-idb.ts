// The field-mode queue's store on the phone (field-mode.md §2, F2): IndexedDB `ops-field`, which
// keeps the photos as blobs across reloads and a dead battery. Browser only; where IndexedDB is
// missing (a private window on some phones) the memory store stands in and the screen says reports
// live only until a reload.
// shortcut: duplicates Pro's outbox-idb.ts because apps may not import each other; share it in a
// package if a third app needs it.
import { memoryStore, type FieldStore, type QueuedReport } from './field-outbox';

const DB = 'ops-field';
const STORE = 'reports';

let shared: Promise<{ store: FieldStore; durable: boolean }> | undefined;
let connection: IDBDatabase | undefined;

/** Lets go of this tab's connection; the next use opens the queue afresh. */
function release() {
  connection?.close();
  connection = undefined;
  shared = undefined;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: 'clientId' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab is deleting the queue (signing out): let it.
      db.onversionchange = () => {
        db.close();
        if (connection === db) release();
      };
      connection = db;
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('indexedDB'));
  });
}

function run<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error ?? new Error('indexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('indexedDB'));
  });
}

/** The phone's queue: IndexedDB when it is there, else memory for this page's life. */
export function fieldStore(): Promise<{ store: FieldStore; durable: boolean }> {
  shared ??= (async () => {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('no indexedDB');
      const db = await open();
      const store: FieldStore = {
        all: () =>
          run<QueuedReport[]>(db, 'readonly', (s) => s.getAll() as IDBRequest<QueuedReport[]>),
        get: (clientId) =>
          run<QueuedReport | undefined>(
            db,
            'readonly',
            (s) => s.get(clientId) as IDBRequest<QueuedReport | undefined>,
          ),
        put: async (report) => {
          await run(db, 'readwrite', (s) => s.put(report));
        },
        remove: async (clientId) => {
          await run(db, 'readwrite', (s) => s.delete(clientId));
        },
      };
      return { store, durable: true };
    } catch {
      return { store: memoryStore(), durable: false };
    }
  })();
  return shared;
}

/**
 * Deletes the queue from this phone, for sign-out (R1-52 APP-4). This tab lets go of it first and
 * other tabs do on `versionchange`; a tab that holds on delays the deletion, not the sign-out.
 */
export function deleteFieldQueue(): Promise<void> {
  release();
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onblocked = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('indexedDB'));
  });
}

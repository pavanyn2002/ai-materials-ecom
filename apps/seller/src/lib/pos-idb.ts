// The tablet's store (docs/design/seller-pos.md §4.1): IndexedDB, which keeps the bill outbox,
// the device's number blocks and the shop's catalogue across reloads and a dead battery. Browser
// only. A number is taken and its bill queued in one transaction over both stores, which
// IndexedDB serialises across tabs, so two tabs never bill the same number. Without IndexedDB
// (a private window) a memory store stands in and the screen says bills live only until reload.
import { memoryBills, type BillStore, type QueuedBill } from './pos-queue';
import { mergeBlocks, takeNumber, type LocalBlock, type ServerBlock } from './pos-numbers';

const DB = 'seller-pos';
const BILLS = 'bills';
const STATE = 'state';
const VERSION = 1;

let connection: Promise<IDBDatabase> | undefined;
const memoryState = new Map<string, unknown>();
let memory: (BillStore & { items: Map<string, QueuedBill> }) | undefined;

function open(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('no indexedDB'));
      return;
    }
    const request = indexedDB.open(DB, VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BILLS)) {
        request.result.createObjectStore(BILLS, { keyPath: 'clientId' });
      }
      if (!request.result.objectStoreNames.contains(STATE)) request.result.createObjectStore(STATE);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      connection = undefined;
      reject(request.error ?? new Error('indexedDB'));
    };
  });
  return connection;
}

/** Whether the tablet's store survives a reload (IndexedDB), or lives in memory. */
export async function durable(): Promise<boolean> {
  try {
    await open();
    return true;
  } catch {
    return false;
  }
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('indexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('indexedDB'));
  });
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('indexedDB'));
  });
}

/** The outbox of bills. */
export async function billStore(): Promise<BillStore> {
  try {
    const db = await open();
    return {
      all: async () => {
        const tx = db.transaction(BILLS, 'readonly');
        const all = await request(tx.objectStore(BILLS).getAll() as IDBRequest<QueuedBill[]>);
        return all;
      },
      put: async (bill) => {
        const tx = db.transaction(BILLS, 'readwrite');
        tx.objectStore(BILLS).put(bill);
        await done(tx);
      },
      remove: async (clientId) => {
        const tx = db.transaction(BILLS, 'readwrite');
        tx.objectStore(BILLS).delete(clientId);
        await done(tx);
      },
    };
  } catch {
    memory ??= memoryBills();
    return memory;
  }
}

export async function readState<T>(key: string): Promise<T | undefined> {
  try {
    const db = await open();
    const tx = db.transaction(STATE, 'readonly');
    return (await request(tx.objectStore(STATE).get(key))) as T | undefined;
  } catch {
    return memoryState.get(key) as T | undefined;
  }
}

export async function writeState(key: string, value: unknown): Promise<void> {
  try {
    const db = await open();
    const tx = db.transaction(STATE, 'readwrite');
    tx.objectStore(STATE).put(value, key);
    await done(tx);
  } catch {
    memoryState.set(key, value);
  }
}

/** The server's open blocks merged into the tablet's, in one transaction (pos-numbers.ts). */
export async function mergeServerBlocks(
  server: readonly ServerBlock[],
  drawn: readonly string[] = [],
): Promise<LocalBlock[]> {
  let db: IDBDatabase;
  try {
    db = await open();
  } catch {
    const merged = mergeBlocks(
      (memoryState.get('blocks') as LocalBlock[] | undefined) ?? [],
      server,
      drawn,
    );
    memoryState.set('blocks', merged);
    return merged;
  }
  const tx = db.transaction(STATE, 'readwrite');
  const state = tx.objectStore(STATE);
  const local = ((await request(state.get('blocks'))) as LocalBlock[] | undefined) ?? [];
  const merged = mergeBlocks(local, server, drawn);
  state.put(merged, 'blocks');
  await done(tx);
  return merged;
}

/**
 * P1, P2: takes the next number of the oldest usable block and queues the bill made with it, in
 * one transaction; null when the tablet has no number left this financial year.
 */
export async function saveBill(
  fy: string,
  make: (number: string) => QueuedBill,
): Promise<QueuedBill | null> {
  let db: IDBDatabase;
  try {
    db = await open();
  } catch {
    const taken = takeNumber((memoryState.get('blocks') as LocalBlock[] | undefined) ?? [], fy);
    if (!taken) return null;
    memoryState.set('blocks', taken.blocks);
    const bill = make(taken.number);
    memory ??= memoryBills();
    await memory.put(bill);
    return bill;
  }
  const tx = db.transaction([STATE, BILLS], 'readwrite');
  const state = tx.objectStore(STATE);
  const blocks = ((await request(state.get('blocks'))) as LocalBlock[] | undefined) ?? [];
  const taken = takeNumber(blocks, fy);
  if (!taken) {
    tx.abort();
    return null;
  }
  const bill = make(taken.number);
  state.put(taken.blocks, 'blocks');
  tx.objectStore(BILLS).put(bill);
  await done(tx);
  return bill;
}

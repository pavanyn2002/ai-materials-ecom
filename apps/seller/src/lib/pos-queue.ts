// The tablet's bill outbox (docs/design/seller-pos.md §4.1, P3; as Pro's, pro-app.md §3.3): a
// bill is written to the tablet with its number and a client id it keeps for life, then sent in
// batches, oldest first. Recorded or replayed, it leaves the outbox; refused, it stays with its
// code for the shop to read and is never resent as it is; no signal, it waits. Bills belong to
// the device and the seller organisation: another organisation signed in never sends them. Pure
// over a store and a transport; the browser's IndexedDB store is pos-idb.ts.
import type { SyncBill } from './pos-bill';

export interface QueuedBill {
  clientId: string;
  orgId: string;
  deviceId: string;
  /** The bill as core-api takes it. */
  body: SyncBill;
  status: 'queued' | 'refused';
  /** core-api's code and words when refused. */
  code?: string | undefined;
  message?: string | undefined;
  queuedAt: string;
}

export interface BillStore {
  all(): Promise<QueuedBill[]>;
  put(bill: QueuedBill): Promise<void>;
  remove(clientId: string): Promise<void>;
}

export interface SyncResult {
  clientId: string;
  outcome: 'recorded' | 'replayed' | 'refused';
  code: string | null;
  message: string | null;
}

/** No signal, the server down or busy, or the session gone: try again later, same ids. */
export class Unreachable extends Error {
  constructor(readonly code = 'unreachable') {
    super(code);
    this.name = 'Unreachable';
  }
}

export interface Transport {
  sync(deviceId: string, bills: SyncBill[]): Promise<{ results: SyncResult[] }>;
}

export const BATCH = 50;

/** What this session may send: its organisation's bills from this device, not refused. */
export const sendable = (bill: QueuedBill, session: { orgId: string; deviceId: string }): boolean =>
  bill.status === 'queued' && bill.orgId === session.orgId && bill.deviceId === session.deviceId;

const byAge = (a: QueuedBill, b: QueuedBill) =>
  a.queuedAt.localeCompare(b.queuedAt) || a.body.number.localeCompare(b.body.number);

export interface FlushResult {
  sent: number;
  refused: number;
  waiting: number;
}

/** Sends this device's bills oldest first, a batch at a time; stops at the first lost signal. */
export async function flush(
  store: BillStore,
  transport: Transport,
  session: { orgId: string; deviceId: string },
): Promise<FlushResult> {
  const pending = (await store.all()).filter((b) => sendable(b, session)).sort(byAge);
  const result: FlushResult = { sent: 0, refused: 0, waiting: 0 };
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH);
    let answer: { results: SyncResult[] };
    try {
      answer = await transport.sync(
        session.deviceId,
        batch.map((b) => b.body),
      );
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      result.waiting = pending.length - i;
      return result;
    }
    for (const bill of batch) {
      const r = answer.results.find((x) => x.clientId === bill.clientId);
      if (!r) {
        result.waiting += 1;
        continue;
      }
      if (r.outcome === 'refused') {
        await store.put({
          ...bill,
          status: 'refused',
          code: r.code ?? 'REFUSED',
          message: r.message ?? undefined,
        });
        result.refused += 1;
      } else {
        await store.remove(bill.clientId);
        result.sent += 1;
      }
    }
  }
  return result;
}

const bills = (n: number) => `${n} bill${n === 1 ? '' : 's'}`;

/** What the outbox says on the tablet. */
export function outboxSummary(
  items: readonly QueuedBill[],
  session: { orgId: string; deviceId: string },
) {
  const mine = items.filter((b) => b.orgId === session.orgId && b.deviceId === session.deviceId);
  const waiting = mine.filter((b) => b.status === 'queued').length;
  const refused = mine.length - waiting;
  const others = items.length - mine.length;
  const parts = [
    waiting ? `${bills(waiting)} waiting to sync` : '',
    refused ? `${bills(refused)} not accepted` : '',
    others ? `${bills(others)} of another business or tablet` : '',
  ].filter(Boolean);
  return {
    waiting,
    refused,
    others,
    text: parts.length ? parts.join(' · ') : 'Every bill is synced.',
  };
}

/** A memory store, for tests and browsers without IndexedDB (nothing survives a reload). */
export function memoryBills(): BillStore & { items: Map<string, QueuedBill> } {
  const items = new Map<string, QueuedBill>();
  return {
    items,
    all: async () => [...items.values()],
    put: async (bill) => {
      items.set(bill.clientId, bill);
    },
    remove: async (clientId) => {
      items.delete(clientId);
    },
  };
}

/** Why core-api refused a bill, in the shop's words. */
export const REFUSALS: Record<string, string> = {
  NUMBER_NOT_ISSUED: 'Its number was not given to this tablet.',
  NUMBER_VOIDED: 'Its number was voided when its block closed.',
  NUMBER_TAKEN: 'Another bill has its number.',
  CLIENT_ID_TAKEN: 'This tablet used the bill’s id for another number.',
  FINANCIAL_YEAR_MISMATCH: 'It was billed outside its numbers’ financial year.',
  BILLED_AT_INVALID: 'The tablet’s clock was wrong when it was billed.',
  BILL_TOTALS_MISMATCH: 'Its totals do not match its lines.',
  TENDERS_INVALID: 'Its payments do not add up to its total.',
  CUSTOMER_INVALID: 'Its customer details are incomplete.',
  OFFER_NOT_AT_LOCATION: 'An item on it is not sold at this shop.',
  PRICE_ABOVE_MRP: 'A price on it is above the MRP.',
  DEVICE_RETIRED: 'This tablet was retired.',
};

export const refusalText = (code: string | undefined): string =>
  (code && REFUSALS[code]) || 'It was not accepted.';

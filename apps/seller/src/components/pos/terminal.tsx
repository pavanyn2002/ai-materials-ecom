'use client';
// The tablet POS (docs/design/seller-pos.md §4.1): scan or search, the seller's own prices, a
// customer GSTIN for a business bill, cash, the seller's UPI QR, card or credit on its own book
// (D26: recorded, never collected). Works with no signal: the shop's catalogue, the device's
// number blocks and the bill outbox live in IndexedDB; a bill takes the next number of its block
// and waits there until it syncs, once (P1–P3). In the app's look (TF-UI-40): the bar with the
// signal and the outbox always in sight, the items beside the payment from tablet width (one
// column on a phone), 48 px targets; the markup only changed, not the logic.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { paiseFromRupees, rupees, rupeesField } from '../../lib/format';
import {
  addToCart,
  billProblem,
  changeDue,
  financialYear,
  findByCode,
  priceLine,
  searchItems,
  syncBody,
  totalsOf,
  upiLink,
  type CartLine,
  type Customer,
  type PosItem,
  type SyncBill,
  type Tender,
  type TenderMethod,
} from '../../lib/pos-bill';
import {
  billStore,
  durable,
  mergeServerBlocks,
  readState,
  saveBill,
  writeState,
} from '../../lib/pos-idb';
import {
  foreignBlocks,
  numbersLeft,
  wantsBlock,
  type LocalBlock,
  type ServerBlock,
} from '../../lib/pos-numbers';
import {
  flush,
  outboxSummary,
  refusalText,
  Unreachable,
  type QueuedBill,
  type SyncResult,
} from '../../lib/pos-queue';
import { cn } from '../ds';
import { Receipt, type Heading, type Shop } from './receipt';
import {
  CART_BOX,
  CART_TD,
  CART_TH,
  CHEVRON,
  METHOD_TILE,
  NUM,
  RESULT,
  SIGNAL,
  SUMMARY,
  TILL_BAR,
  TILL_CARD,
  TILL_CONTROL,
  TILL_FIELD,
  TILL_MAIN,
  TILL_PROBLEM,
  TILL_WARN,
  TOTAL,
  till,
} from './till-styles';
import { UpiQr } from './upi-qr';

interface Snapshot {
  session: { orgId: string; orgName: string; userId: string };
  settings: { prefix: string; upiId: string | null; upiName: string | null };
  heading: Heading | null;
  device: {
    id: string;
    name: string;
    status: string;
    location: Shop | null;
    blocks: ServerBlock[];
  };
  catalogue: { at: string; items: PosItem[] };
}

const METHODS: { method: TenderMethod; label: string }[] = [
  { method: 'cash', label: 'Cash' },
  { method: 'upi', label: 'UPI' },
  { method: 'card', label: 'Card' },
  { method: 'credit', label: 'Credit' },
];
const REFRESH_MS = 30_000;
const DEVICE_ID = /^pdv_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * A refusal that ends billing on this tablet until a sync succeeds again: the business signed in
 * is not the tablet's, or the member lost the counter or the device. Bills already made stay
 * queued (it is still Unreachable to the outbox); no new bill is made in a series not theirs.
 */
class Halted extends Unreachable {}
const HALT_STATUSES = new Set([403, 404, 409]);

/** The answer a route handler gave, or Unreachable for no signal, the server, or the session. */
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
    });
  } catch {
    throw new Unreachable();
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.ok) return body;
  const code = body.error ?? `HTTP_${res.status}`;
  throw HALT_STATUSES.has(res.status) ? new Halted(code) : new Unreachable(code);
}

export function Terminal() {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [blocks, setBlocks] = useState<LocalBlock[]>([]);
  const [queue, setQueue] = useState<QueuedBill[]>([]);
  const [online, setOnline] = useState(true);
  const [stored, setStored] = useState(true);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Why this tablet may not bill now (a Halted answer), until a sync succeeds. */
  const [halted, setHalted] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [query, setQuery] = useState('');
  const [customer, setCustomer] = useState<Customer>({});
  const [method, setMethod] = useState<TenderMethod>('cash');
  const [split, setSplit] = useState<{ method: TenderMethod; amount: string } | null>(null);
  const [received, setReceived] = useState('');
  const [reference, setReference] = useState('');
  const [printed, setPrinted] = useState<SyncBill | null>(null);
  const busy = useRef(false);
  /** A sync asked for while one runs: it runs again once that one ends. */
  const pending = useRef(false);
  const search = useRef<HTMLInputElement>(null);

  const items = useMemo(() => snapshot?.catalogue.items ?? [], [snapshot]);
  const byOffer = useMemo(() => new Map(items.map((i) => [i.offerId, i])), [items]);
  const fy = financialYear(new Date());
  const left = numbersLeft(blocks, fy);
  const session = snapshot && deviceId ? { orgId: snapshot.session.orgId, deviceId } : null;

  const reloadQueue = useCallback(async () => setQueue(await (await billStore()).all()), []);

  /** Refresh what the tablet keeps, send the outbox, and ask for numbers when running low. */
  const sync = useCallback(
    async (id: string) => {
      if (busy.current) {
        pending.current = true;
        return;
      }
      busy.current = true;
      try {
        const fresh = await call<Snapshot>(`/api/pos/state?deviceId=${id}`);
        await writeState('snapshot', fresh);
        setSnapshot(fresh);
        let merged = await mergeServerBlocks(fresh.device.blocks);
        const store = await billStore();
        const sent = await flush(
          store,
          {
            sync: async (deviceId, bills) => {
              const answer = await call<{
                results: SyncResult[];
                device: { blocks: ServerBlock[] };
              }>('/api/pos/sync', {
                method: 'POST',
                body: JSON.stringify({ orgId: fresh.session.orgId, deviceId, bills }),
              });
              merged = await mergeServerBlocks(answer.device.blocks);
              return answer;
            },
          },
          { orgId: fresh.session.orgId, deviceId: id },
        );
        let open = fresh.device.blocks;
        if (fresh.device.status === 'active' && wantsBlock(merged, financialYear(new Date()))) {
          // Only a block this tablet drew is billed from (P1): its id comes back with the draw.
          const drawn = await call<ServerBlock>('/api/pos/blocks', {
            method: 'POST',
            body: JSON.stringify({ orgId: fresh.session.orgId, deviceId: id }),
          }).catch(() => undefined);
          const again = await call<Snapshot>(`/api/pos/state?deviceId=${id}`);
          await writeState('snapshot', again);
          setSnapshot(again);
          open = again.device.blocks;
          merged = await mergeServerBlocks(open, drawn ? [drawn.id] : []);
        }
        setBlocks(merged);
        setOnline(true);
        setHalted(null);
        const foreign = foreignBlocks(merged, open).length;
        setNotice(
          [
            sent.refused ? `${sent.refused} bill(s) were not accepted: see below.` : null,
            foreign
              ? `${foreign} open number block(s) of this counter are not on this tablet: an owner closes them in the counter's set-up.`
              : null,
          ]
            .filter(Boolean)
            .join(' ') || null,
        );
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        setOnline(false);
        if (error instanceof Halted) {
          setHalted(
            error.code === 'ORG_CHANGED'
              ? 'Another business is signed in: this tablet bills only for its own.'
              : 'This counter is not open to you on this tablet any more: ask your owner.',
          );
        }
        if (error.code === 'UNAUTHENTICATED')
          setNotice('Sign in again to sync; your bills are kept on this tablet.');
        else if (error.code === 'ORG_CHANGED')
          setNotice('Another business is signed in; these bills wait for theirs.');
      } finally {
        busy.current = false;
        await reloadQueue();
      }
      if (pending.current) {
        pending.current = false;
        await sync(id);
      }
    },
    [reloadQueue],
  );

  // Boot: the device from the link or the tablet, then what it keeps, then a sync.
  useEffect(() => {
    let live = true;
    void (async () => {
      setStored(await durable());
      const linked = new URLSearchParams(window.location.search).get('device');
      const kept = await readState<string>('deviceId');
      const id = linked && DEVICE_ID.test(linked) ? linked : (kept ?? null);
      if (id && id !== kept) {
        await writeState('deviceId', id);
        await writeState('snapshot', null);
        // Another device's blocks are never billed from under this one's id (P1).
        await writeState('blocks', []);
      }
      const keptSnapshot = id === kept ? await readState<Snapshot>('snapshot') : undefined;
      if (!live) return;
      setDeviceId(id);
      if (keptSnapshot) setSnapshot(keptSnapshot);
      setBlocks((await readState<LocalBlock[]>('blocks')) ?? []);
      await reloadQueue();
      setReady(true);
      if (id) await sync(id);
    })();
    return () => {
      live = false;
    };
  }, [reloadQueue, sync]);

  useEffect(() => {
    if (!deviceId) return;
    const again = () => void sync(deviceId);
    const offline = () => setOnline(false);
    window.addEventListener('online', again);
    window.addEventListener('offline', offline);
    const timer = window.setInterval(() => {
      if (navigator.onLine) again();
    }, REFRESH_MS);
    return () => {
      window.removeEventListener('online', again);
      window.removeEventListener('offline', offline);
      window.clearInterval(timer);
    };
  }, [deviceId, sync]);

  const priced = cart.map(priceLine);
  const totals = totalsOf(priced);
  const splitPaise = split ? BigInt(paiseFromRupees(split.amount) ?? '0') : 0n;
  const tenders: Tender[] = [
    {
      method,
      amountPaise: totals.totalPaise - splitPaise,
      receivedPaise:
        method === 'cash' && received ? BigInt(paiseFromRupees(received) ?? '0') : null,
      reference: reference || null,
    },
    ...(split ? [{ method: split.method, amountPaise: splitPaise }] : []),
  ];
  const problem = billProblem(cart, tenders, customer);
  const upi = tenders.find((t) => t.method === 'upi');
  const link = upi
    ? upiLink({
        upiId: snapshot?.settings.upiId ?? null,
        upiName: snapshot?.settings.upiName ?? null,
        amountPaise: upi.amountPaise,
        note: `Bill at ${snapshot?.device.location?.name ?? 'the counter'}`,
      })
    : null;

  function add(item: PosItem) {
    if (item.gstRateBps === null) {
      setNotice(`${item.title} has no GST rate yet; ask your owner.`);
      return;
    }
    setCart((c) => addToCart(c, item));
    setQuery('');
    search.current?.focus();
  }

  function scanned(event: FormEvent) {
    event.preventDefault();
    const found = findByCode(items, query);
    if (found) add(found);
    else if (searchItems(items, query).length === 1) add(searchItems(items, query)[0]!);
  }

  async function save() {
    if (!snapshot || !deviceId || problem || halted) return;
    const billedAt = new Date().toISOString();
    const clientId = crypto.randomUUID();
    const bill = await saveBill(financialYear(new Date(billedAt)), (number) => ({
      clientId,
      orgId: snapshot.session.orgId,
      deviceId,
      body: syncBody({ clientId, number, billedAt, lines: cart, customer, tenders }),
      status: 'queued',
      queuedAt: billedAt,
    }));
    if (!bill) {
      setNotice('No bill numbers left on this tablet: connect to the internet to get more.');
      return;
    }
    setBlocks((await readState<LocalBlock[]>('blocks')) ?? []);
    setPrinted(bill.body);
    setCart([]);
    setCustomer({});
    setSplit(null);
    setReceived('');
    setReference('');
    setMethod('cash');
    await reloadQueue();
    if (navigator.onLine) void sync(deviceId);
  }

  if (!ready) {
    return (
      <p className="mx-auto my-16 max-w-xl text-center text-ink-muted">Opening the counter…</p>
    );
  }
  if (!deviceId) {
    return (
      <section className={cn(TILL_CARD, 'mx-auto my-16 max-w-xl items-center text-center')}>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-ink">
          This tablet is not set up
        </h1>
        <p className="text-ink-muted">
          An owner registers it for a shop in Seller Hub, then opens the counter from there.
        </p>
        <a className={till('brand')} href="/pos/setup">
          Set up the counter
        </a>
      </section>
    );
  }
  const summary = session ? outboxSummary(queue, session) : null;
  const refused = queue.filter((b) => b.status === 'refused' && b.deviceId === deviceId);
  const results = query && !findByCode(items, query) ? searchItems(items, query) : [];
  const cash = tenders.find((t) => t.method === 'cash');

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-4">
      <header data-slot="pos-bar" className={TILL_BAR}>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <strong className="font-semibold text-ink">
            {snapshot?.device.location?.name ?? 'Counter'}
          </strong>
          <span className="text-ink-muted"> · {snapshot?.device.name}</span>
        </div>
        <p
          role="status"
          data-online={online ? '' : undefined}
          className={cn(SIGNAL, online ? 'text-success-fg' : 'text-warning-fg')}
        >
          {online ? 'Online' : 'Offline: bills are kept on this tablet'}
        </p>
        <p data-slot="pos-queue" aria-live="polite" className="min-w-0 text-ink-muted sm:ms-auto">
          {summary?.text ?? ''} · {left} numbers left
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={till()} onClick={() => void sync(deviceId)}>
            Sync now
          </button>
          <a className={till()} href="/pos/day-end">
            Day-end
          </a>
        </div>
      </header>
      {!stored ? (
        <p className={TILL_WARN}>
          This browser keeps bills only until the page reloads. Sync before closing it.
        </p>
      ) : null}
      {halted ? <p className={TILL_WARN}>{halted}</p> : null}
      {notice ? <p className={TILL_WARN}>{notice}</p> : null}
      {snapshot?.device.status === 'retired' ? (
        <p className={TILL_WARN}>This tablet was retired; it cannot bill.</p>
      ) : null}

      {printed ? (
        <section
          className={cn(TILL_CARD, 'print:border-0 print:p-0 print:shadow-none')}
          aria-label="Bill saved"
        >
          <Receipt
            bill={printed}
            heading={snapshot?.heading ?? null}
            shop={snapshot?.device.location ?? null}
            items={byOffer}
          />
          <div className="flex flex-wrap justify-end gap-3 print:hidden">
            <button type="button" className={till()} onClick={() => window.print()}>
              Print
            </button>
            <button type="button" className={till('brand')} onClick={() => setPrinted(null)}>
              New bill
            </button>
          </div>
        </section>
      ) : (
        <div className={TILL_MAIN}>
          <section className={TILL_CARD} aria-label="Items">
            <form onSubmit={scanned} className={TILL_FIELD}>
              <label htmlFor="pos-scan" className="text-base font-semibold">
                Scan or search
              </label>
              <input
                id="pos-scan"
                ref={search}
                autoFocus
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Barcode, SKU or name"
                className={cn(TILL_CONTROL, 'min-h-14 text-lg sm:text-lg')}
              />
            </form>
            {results.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {results.map((i) => (
                  <li key={i.offerId}>
                    <button type="button" onClick={() => add(i)} className={RESULT}>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{i.description}</span>
                      <span className={cn(NUM, 'font-semibold')}>{rupees(i.pricePaise)}</span>
                      <span className="col-span-2 text-sm text-ink-muted sm:col-span-1">
                        {i.available === null ? 'in stock' : `${i.available} left`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div role="region" aria-label="Bill lines" tabIndex={0} className={CART_BOX}>
              <table className="w-full min-w-[30rem] border-collapse text-sm">
                <caption className="sr-only">Bill lines</caption>
                <thead>
                  <tr>
                    <th scope="col" className={CART_TH}>
                      Item
                    </th>
                    <th scope="col" className={CART_TH}>
                      Qty
                    </th>
                    <th scope="col" className={CART_TH}>
                      Price (₹, before GST)
                    </th>
                    <th scope="col" className={cn(CART_TH, 'text-right')}>
                      Amount
                    </th>
                    <th scope="col" className={CART_TH}>
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {priced.map((l, i) => {
                    const item = byOffer.get(l.offerId);
                    return (
                      <tr key={l.offerId}>
                        <td className={cn(CART_TD, '[overflow-wrap:anywhere]')}>
                          {item?.description ?? l.offerId}
                        </td>
                        <td className={CART_TD}>
                          <input
                            aria-label={`Quantity of ${item?.title ?? 'item'}`}
                            inputMode="numeric"
                            value={String(l.quantity)}
                            onChange={(e) => {
                              const q = Number.parseInt(e.target.value, 10);
                              setCart((c) =>
                                c.map((x, j) =>
                                  j === i ? { ...x, quantity: Number.isFinite(q) ? q : 0 } : x,
                                ),
                              );
                            }}
                            className={cn(TILL_CONTROL, 'w-20 text-right')}
                          />
                        </td>
                        <td className={CART_TD}>
                          <input
                            aria-label={`Price of ${item?.title ?? 'item'}`}
                            inputMode="decimal"
                            defaultValue={rupeesField(String(l.unitPricePaise))}
                            onChange={(e) => {
                              const p = paiseFromRupees(e.target.value);
                              setCart((c) =>
                                c.map((x, j) =>
                                  j === i ? { ...x, unitPricePaise: BigInt(p ?? '0') } : x,
                                ),
                              );
                            }}
                            className={cn(TILL_CONTROL, 'w-28 text-right')}
                          />
                        </td>
                        <td className={cn(CART_TD, NUM, 'font-semibold')}>
                          {rupees(l.totalPaise)}
                        </td>
                        <td className={CART_TD}>
                          <button
                            type="button"
                            className={till()}
                            onClick={() => setCart((c) => c.filter((_, j) => j !== i))}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className={TILL_CARD} aria-label="Payment">
            <dl className="flex flex-col gap-1 text-sm">
              <div className="flex justify-between gap-4 text-ink-muted">
                <dt>Taxable</dt>
                <dd className={NUM}>{rupees(totals.taxablePaise)}</dd>
              </div>
              <div className="flex justify-between gap-4 text-ink-muted">
                <dt>CGST + SGST</dt>
                <dd className={NUM}>{rupees(totals.cgstPaise + totals.sgstPaise)}</dd>
              </div>
              <div className={TOTAL}>
                <dt className="text-xl sm:text-2xl">Total</dt>
                <dd className={NUM}>{rupees(totals.totalPaise)}</dd>
              </div>
            </dl>
            <fieldset className="grid min-w-0 grid-cols-4 gap-2">
              <legend className="mb-2 text-sm font-semibold text-ink">Paid by</legend>
              {METHODS.map((m) => (
                <label key={m.method} className={METHOD_TILE}>
                  <input
                    type="radio"
                    name="method"
                    checked={method === m.method}
                    onChange={() => setMethod(m.method)}
                    className="sr-only"
                  />
                  {m.label}
                </label>
              ))}
            </fieldset>
            {method === 'cash' ? (
              <label className={TILL_FIELD}>
                Cash received (₹)
                <input
                  inputMode="decimal"
                  value={received}
                  onChange={(e) => setReceived(e.target.value)}
                  className={TILL_CONTROL}
                />
                {cash && changeDue(cash) > 0n ? (
                  <span className="text-lg font-semibold text-ink tabular-nums">
                    Change {rupees(changeDue(cash))}
                  </span>
                ) : null}
              </label>
            ) : null}
            {method === 'card' || method === 'upi' ? (
              <label className={TILL_FIELD}>
                {method === 'card' ? 'Card terminal reference' : 'UPI reference'} (optional)
                <input
                  value={reference}
                  maxLength={40}
                  onChange={(e) => setReference(e.target.value)}
                  className={TILL_CONTROL}
                />
              </label>
            ) : null}
            {link ? <UpiQr link={link} label={`Pay ${rupees(upi!.amountPaise)} by UPI`} /> : null}
            {upi && !link ? (
              <p className={TILL_WARN}>Add your UPI id in the counter’s setup to show a QR.</p>
            ) : null}
            {split ? (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                <label className={TILL_FIELD}>
                  Also paid by
                  <select
                    value={split.method}
                    onChange={(e) => setSplit({ ...split, method: e.target.value as TenderMethod })}
                    className={TILL_CONTROL}
                  >
                    {METHODS.filter((m) => m.method !== method).map((m) => (
                      <option key={m.method} value={m.method}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={TILL_FIELD}>
                  Amount (₹)
                  <input
                    inputMode="decimal"
                    value={split.amount}
                    onChange={(e) => setSplit({ ...split, amount: e.target.value })}
                    className={TILL_CONTROL}
                  />
                </label>
                <button
                  type="button"
                  className={cn(till(), 'justify-self-start')}
                  onClick={() => setSplit(null)}
                >
                  One payment
                </button>
              </div>
            ) : (
              <button
                type="button"
                className={cn(till(), 'self-start')}
                onClick={() =>
                  setSplit({ method: method === 'credit' ? 'cash' : 'credit', amount: '' })
                }
              >
                Split payment
              </button>
            )}
            <details className="group rounded-xl border border-border">
              <summary className={SUMMARY}>
                <span>Customer (needed for credit or a business bill)</span>
                <span aria-hidden="true" className={CHEVRON}>
                  ▾
                </span>
              </summary>
              <div className="grid min-w-0 grid-cols-1 gap-3 px-4 pb-4">
                {(
                  [
                    ['name', 'Name', 80],
                    ['phone', 'Mobile', 10],
                    ['gstin', 'GSTIN', 15],
                    ['legalName', 'Legal name of the business', 120],
                  ] as const
                ).map(([key, label, max]) => (
                  <label key={key} className={TILL_FIELD}>
                    {label}
                    <input
                      value={customer[key] ?? ''}
                      maxLength={max}
                      onChange={(e) =>
                        setCustomer({
                          ...customer,
                          [key]: key === 'gstin' ? e.target.value.toUpperCase() : e.target.value,
                        })
                      }
                      className={TILL_CONTROL}
                    />
                  </label>
                ))}
              </div>
            </details>
            {problem && cart.length > 0 ? <p className={TILL_PROBLEM}>{problem}</p> : null}
            <button
              type="button"
              className={cn(till('brand'), 'min-h-14 w-full text-lg')}
              disabled={
                Boolean(problem) ||
                Boolean(halted) ||
                left === 0 ||
                snapshot?.device.status === 'retired'
              }
              onClick={() => void save()}
            >
              Save bill
            </button>
            {left === 0 ? (
              <p className={TILL_WARN}>No bill numbers left: connect to get more.</p>
            ) : null}
          </section>
        </div>
      )}

      {refused.length > 0 ? (
        <section className={cn(TILL_CARD, 'print:hidden')} aria-label="Bills not accepted">
          <h2 className="font-heading text-lg font-semibold text-ink">Not accepted</h2>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
            {refused.map((b) => (
              <li key={b.clientId} className="[overflow-wrap:anywhere]">
                {b.body.number} · {rupees(b.body.totals.totalPaise)}: {refusalText(b.code)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

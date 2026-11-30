// A person's own orders as dated facts for a support answer (docs/design/voice-support.md §3, V8
// to V10; plan TD-25). The orders are read by the caller's user id through the calls their
// order pages use; this only writes them down: each order's state in the record's own word, its
// dates, its payment, and, said outright, that a record has not changed for a while and what the
// records do not hold. Orders are "Order 1", suppliers "Supplier A" to the model (no id, no
// name); the citation's label carries the supplier's name back to the person. Pure.
import { istMoment } from './exception-facts';
import { factValue, keyed, type Fact } from './grounded-rules';
import { supplierLetter } from './offer-explanations';
import type { OrderStatus } from './rules';
import type { MaterialsOrder } from './schema';
import type { Checkout } from './schema-marketplace';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** The lines of an order a fact names; the rest are counted. */
const LINES_NAMED = 3;

/** States an order still moves from; the others are final or only wait for money to settle. */
const IN_PROGRESS: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'pending_payment',
  'paid',
  'confirmed',
  'dispatched',
  'claimed',
  'refunding',
  'returning',
]);

export type SupportOrder = Pick<
  MaterialsOrder,
  | 'id'
  | 'kind'
  | 'checkoutId'
  | 'sellerOrgId'
  | 'status'
  | 'lines'
  | 'promisedDate'
  | 'createdAt'
  | 'updatedAt'
  | 'confirmedAt'
  | 'dispatchedAt'
  | 'deliveredAt'
  | 'acknowledgedAt'
  | 'refundRequestedAt'
  | 'refundedAt'
>;
export type SupportCheckout = Pick<Checkout, 'id' | 'status' | 'paidAt' | 'lapsedAt' | 'updatedAt'>;

/** An order as the plain list beside an answer shows it (A7), and as its link is made. */
export interface SupportRecord {
  id: string;
  kind: SupportOrder['kind'];
  /** A shop order's page is its checkout's. */
  checkoutId: string | null;
  /** The supplier's name and the day it was placed. */
  label: string;
  status: OrderStatus;
  placedAt: Date;
  /** When the record last changed. */
  at: Date;
  /** V10: in progress and unchanged for longer than the limit. */
  stale: boolean;
}

export interface SupportFacts {
  records: SupportRecord[];
  facts: Fact[];
  /** The ids of the orders said to be possibly out of date. */
  staleIds: ReadonlySet<string>;
}

const day = (at: Date) => istMoment(at).slice(0, 10);

/** A date, or a date with its time, as a fact writes it (`istMoment`). */
const MOMENT = /\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2} IST)?/g;
/** Words a point may use beside those of its facts: they state nothing by themselves. */
const PLAIN_WORDS = new Set(
  'the and for with was were are its it is of on in at to by from as that this these those has have had not no yet your you order orders supplier record records said says say hold holds held state states stated also but or an be been both each which when since then there so does do did any all only still what where'.split(
    ' ',
  ),
);
const wordsIn = (text: string): string[] => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
/** A fact's or a point's own words: without what it quotes from a record (`"…"`). */
const unquoted = (text: string): string => text.replace(/"[^"]*"/g, ' ');

export type Unheld = 'contact' | 'unknown_moment' | 'unknown_word';

/**
 * V9, beyond the note's own check: what a point of an answer may not do even with every figure
 * found in its facts. A date or a time must stand whole in a cited fact (never put together from
 * the figures of two); every word of the point's own must be a cited fact's own word or a plain
 * one (so words a seller wrote into a product's name cannot become the answer's, and nothing is
 * said of an order that its record does not say); and it names no address, link or handle.
 */
export function unheld(point: {
  text: string;
  cites: readonly Pick<Fact, 'text'>[];
}): Unheld | null {
  if (/@|:\/\/|www\.|\.(?:com|in|net|org|io)\b/i.test(point.text)) return 'contact';
  const cited = point.cites.map((fact) => fact.text).join('\n');
  const moments = point.text.match(MOMENT) ?? [];
  if (moments.some((moment) => !cited.includes(moment))) return 'unknown_moment';
  const known = new Set(wordsIn(unquoted(cited)));
  const own = wordsIn(unquoted(point.text));
  return own.every((word) => known.has(word) || PLAIN_WORDS.has(word)) ? null : 'unknown_word';
}

/** V8, §3: the newest orders within the days allowed, at most `max`. */
export function recentOrders<T extends Pick<SupportOrder, 'id' | 'createdAt'>>(
  orders: readonly T[],
  limits: { max: number; days: number; now: Date },
): T[] {
  const since = limits.now.getTime() - limits.days * DAY_MS;
  return orders
    .filter((o, at) => orders.findIndex((other) => other.id === o.id) === at)
    .filter((o) => o.createdAt.getTime() >= since)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
    .slice(0, limits.max);
}

export const isStale = (
  order: Pick<SupportOrder, 'status' | 'updatedAt'>,
  limits: { staleAfterHours: number; now: Date },
): boolean =>
  IN_PROGRESS.has(order.status) &&
  limits.now.getTime() - order.updatedAt.getTime() > limits.staleAfterHours * HOUR_MS;

function linesText(order: SupportOrder): string {
  const named = order.lines
    .slice(0, LINES_NAMED)
    .map((l) => `"${factValue(l.description, 60)}" ${l.quantity} ${l.unit}`);
  const rest = order.lines.length - named.length;
  return rest > 0 ? `${named.join(', ')} and ${rest} more lines` : named.join(', ');
}

/** The order's dated steps as the record holds them; null when it holds none yet. */
function stepsText(name: string, order: SupportOrder): string | null {
  const steps = [
    order.confirmedAt ? `confirmed by the supplier on ${istMoment(order.confirmedAt)}` : null,
    order.dispatchedAt ? `dispatched on ${istMoment(order.dispatchedAt)}` : null,
    order.deliveredAt ? `delivered on ${istMoment(order.deliveredAt)}` : null,
    order.acknowledgedAt ? `received by the buyer on ${istMoment(order.acknowledgedAt)}` : null,
    order.refundRequestedAt ? `a refund asked for on ${istMoment(order.refundRequestedAt)}` : null,
    order.refundedAt ? `refunded on ${istMoment(order.refundedAt)}` : null,
  ].filter((step): step is string => step !== null);
  const given = order.promisedDate
    ? `The date given for its delivery is ${order.promisedDate}.`
    : null;
  if (steps.length === 0) return given ? `${name}: ${given}` : null;
  return `${name}: ${steps.join('; ')}.${given ? ` ${given}` : ''}`;
}

function paymentText(names: readonly string[], checkout: SupportCheckout): string {
  const whose = names.join(' and ');
  if (checkout.status === 'paid' && checkout.paidAt) {
    return `The payment for ${whose} is "paid" since ${istMoment(checkout.paidAt)}.`;
  }
  if (checkout.status === 'lapsed') {
    return `The payment for ${whose} is "lapsed"${
      checkout.lapsedAt ? ` since ${istMoment(checkout.lapsedAt)}` : ''
    }: it was not paid in the time allowed.`;
  }
  return `The payment for ${whose} is "${checkout.status}": the record holds no payment yet.`;
}

type Unkeyed = Omit<Fact, 'key'>;

function orderFacts(
  name: string,
  supplier: string,
  record: SupportRecord,
  order: SupportOrder,
): Unkeyed[] {
  const source = { kind: 'order' as const, id: order.id, label: record.label, at: record.at };
  const steps = stepsText(name, order);
  return [
    {
      text: `${name} was placed on ${istMoment(order.createdAt)} with ${supplier}; its state in the record is "${order.status}"; it holds ${linesText(order)}.`,
      source,
    },
    ...(steps ? [{ text: steps, source }] : []),
    ...(record.stale
      ? [
          {
            text: `The record of ${name} has not changed since ${istMoment(record.at)}; it may be out of date.`,
            source,
          },
        ]
      : []),
  ];
}

/**
 * §3: the orders as records and facts. `names` gives each supplier's name for the labels only;
 * `checkouts` are the orders' own (a project order has none).
 */
export function supportFacts(
  orders: readonly SupportOrder[],
  checkouts: readonly SupportCheckout[],
  names: ReadonlyMap<string, string>,
  limits: { staleAfterHours: number; now: Date },
): SupportFacts {
  const sellers = [...new Set(orders.map((o) => o.sellerOrgId))];
  const records = orders.map((order): SupportRecord => ({
    id: order.id,
    kind: order.kind,
    checkoutId: order.checkoutId,
    label: `${names.get(order.sellerOrgId) ?? 'Supplier'} · ${day(order.createdAt)}`,
    status: order.status,
    placedAt: order.createdAt,
    at: order.updatedAt,
    stale: isStale(order, limits),
  }));
  const nameOf = (id: string) => `Order ${orders.findIndex((o) => o.id === id) + 1}`;
  const perOrder = orders.flatMap((order, at) =>
    orderFacts(
      nameOf(order.id),
      supplierLetter(sellers.indexOf(order.sellerOrgId)),
      records[at]!,
      order,
    ),
  );
  const payments = checkouts.flatMap((checkout): Unkeyed[] => {
    const paid = orders.filter((o) => o.checkoutId === checkout.id);
    if (paid.length === 0) return [];
    return [
      {
        text: paymentText(
          paid.map((o) => nameOf(o.id)),
          checkout,
        ),
        source: {
          kind: 'payment',
          id: checkout.id,
          label: records.find((r) => r.id === paid[0]!.id)!.label,
          at: checkout.paidAt ?? checkout.lapsedAt ?? checkout.updatedAt,
        },
      },
    ];
  });
  const unknown: Unkeyed[] =
    orders.length === 0
      ? []
      : [
          {
            text: 'The records hold no live location of a consignment and no hour of delivery beyond the dates above.',
            source: {
              kind: 'assumption',
              id: null,
              label: 'What the records do not hold',
              at: null,
            },
          },
        ];
  return {
    records,
    facts: keyed([...perOrder, ...payments, ...unknown]),
    staleIds: new Set(records.filter((r) => r.stale).map((r) => r.id)),
  };
}

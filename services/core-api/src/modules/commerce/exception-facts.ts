// An order exception as facts (docs/design/grounded-assistance.md §3.5; plan TD-20), pure:
// the exception Ops already see (supplier-fulfilment.md F7 to F10), its order and its history,
// each written as a dated statement a summary may cite. Nobody is named: an actor is "staff",
// "the supplier's side" or "the system"; ids stay in the citations. Free text people wrote (the
// carrier's note, a step's note, the evidence) is quoted as data.
import { factValue, keyed, type Fact } from './grounded-rules';
import type { MaterialsOrder } from './schema';
import type { OrderExceptionActionRow, OrderExceptionRow } from './schema-fulfilment';

const IST_MS = 19_800_000;
/** `2026-11-18 14:05 IST`: the time as Ops read it. */
export const istMoment = (at: Date) =>
  `${new Date(at.getTime() + IST_MS).toISOString().slice(0, 16).replace('T', ' ')} IST`;

const words = (code: string) =>
  code
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .toLowerCase();
/** `oex_01H…`, a UUID: a record's or a person's id, never a fact (a code such as `buyer_unavailable` is not one). */
const ID_SHAPED = /^[a-z]{2,5}_[0-9][0-9A-Za-z]{9,}$|^[0-9a-f]{8}-[0-9a-f]{4}-/i;
const quoted = (text: string, max = 160) => `"${factValue(text, max)}"`;
const ACTORS = {
  staff: 'staff',
  user: 'the supplier’s or buyer’s side',
  service: 'a service',
  system: 'the system',
} as const;

function actionText(action: OrderExceptionActionRow): string {
  const detail = Object.entries(action.detail)
    // Who did it is a person: the actor's kind is said, never an id. Keys are camelCase
    // (`eventId`, `deliveryId`) or plain (`from`, `to`: staff ids on a handover); a value shaped
    // as an id is left out whatever its key, and a length is no fact of the trouble.
    .filter(
      ([key, value]) =>
        value !== null &&
        !/(id|by|owner|length)$|^(from|to)$/i.test(key) &&
        !ID_SHAPED.test(String(value)),
    )
    .map(([key, value]): [string, string | number | null] => {
      const at = /At$/.test(key) && typeof value === 'string' ? new Date(value) : null;
      return [key, at && !Number.isNaN(at.getTime()) ? istMoment(at) : value];
    })
    .map(([key, value]) => `${words(key)} ${quoted(String(value), 80)}`);
  return `${istMoment(action.at)}: ${words(action.action)} by ${ACTORS[action.actorType]}${
    detail.length > 0 ? `; ${detail.join(', ')}` : ''
  }.`;
}

/** The most history entries a summary is written from: the newest, when there are more. */
export const MAX_EXCEPTION_ACTIONS = 40;

export function exceptionFacts(
  exception: OrderExceptionRow,
  order: Pick<MaterialsOrder, 'id' | 'status' | 'promisedDate'>,
  actions: readonly OrderExceptionActionRow[],
): Fact[] {
  const own = { kind: 'exception' as const, id: exception.id, label: words(exception.kind) };
  const facts: Omit<Fact, 'key'>[] = [
    {
      text: `The order is ${quoted(words(order.status))}${
        order.promisedDate
          ? `; it was promised for ${order.promisedDate}`
          : '; no date was promised'
      }.`,
      source: { kind: 'order', id: order.id, label: 'The order', at: null },
    },
    {
      text: `The exception is ${quoted(words(exception.kind))}, occurrence ${exception.occurrence} for this order, found by ${quoted(words(exception.source))}; the trouble began ${istMoment(exception.since)}; it is ${exception.status}.`,
      source: { ...own, at: exception.openedAt },
    },
  ];
  if (exception.shipmentId) {
    facts.push({
      text: 'It is about a shipment of the order.',
      source: { kind: 'shipment', id: exception.shipmentId, label: 'The shipment', at: null },
    });
  }
  if (exception.note) {
    facts.push({
      text: `The carrier or the supplier wrote: ${quoted(exception.note)}.`,
      source: { ...own, at: exception.since },
    });
  }
  facts.push({
    text: `A first answer was due by ${istMoment(exception.respondBy)} and ${
      exception.respondedAt ? `was given ${istMoment(exception.respondedAt)}` : 'has not been given'
    }; it is to be resolved by ${istMoment(exception.resolveBy)}.`,
    source: { ...own, at: exception.respondedAt },
  });
  if (exception.escalationLevel > 0 && exception.escalatedAt) {
    facts.push({
      text: `It was escalated to level ${exception.escalationLevel} on ${istMoment(exception.escalatedAt)}${
        exception.escalationReason ? `: ${quoted(words(exception.escalationReason))}` : ''
      }.`,
      source: { ...own, at: exception.escalatedAt },
    });
  }
  facts.push({
    text: `${exception.ownerId ? 'It has an owner at Ops' : 'It has no owner at Ops yet'}; the next step is ${quoted(words(exception.nextStep))}${
      exception.nextStepDue ? `, due ${istMoment(exception.nextStepDue)}` : ''
    }${exception.nextStepNote ? `, with the note ${quoted(exception.nextStepNote)}` : ''}.`,
    source: { ...own, at: exception.assignedAt },
  });
  facts.push({
    text:
      exception.noticeEventId === null
        ? 'The buyer has not been told of it.'
        : exception.noticeFailedAt
          ? `The buyer’s notice was sent and reported undelivered ${istMoment(exception.noticeFailedAt)}.`
          : 'The buyer was told of it.',
    source: { ...own, at: exception.noticeFailedAt },
  });
  for (const action of actions.slice(-MAX_EXCEPTION_ACTIONS)) {
    facts.push({ text: actionText(action), source: { ...own, at: action.at } });
  }
  if (exception.resolvedAt) {
    facts.push({
      text: `It was resolved ${istMoment(exception.resolvedAt)}${
        exception.resolution ? ` as ${quoted(words(exception.resolution))}` : ''
      }${exception.evidence ? `; the evidence given: ${quoted(exception.evidence)}` : ''}.`,
      source: { ...own, at: exception.resolvedAt },
    });
  }
  return keyed(facts);
}

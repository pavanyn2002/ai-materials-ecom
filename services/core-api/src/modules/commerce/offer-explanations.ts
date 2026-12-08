// A note on an RFQ's comparison (docs/design/grounded-assistance.md §3.2; plan TD-20): the
// comparison TD-03 already works out (rfqs.md §10.2), written as dated facts, and a grounded AI
// note over them. Suppliers are named by letter to the model (their names never reach it); the
// citations carry the names back to the buyer, who already sees them. Nothing is written,
// ranked or chosen: the comparison's own arithmetic stays the authority.
import { istDate, type Clock } from '@platform/kernel';
import type { AiDrafts } from '../ai';
import type { SettingsReader } from '../settings';
import { ASSIST_NOTE_POINTS, ASSIST_OFFER_EXPLANATIONS } from './assist-settings';
import type { BoqAccess } from './boq-owners';
import { groundedNote, type Note, type OnUngrounded } from './grounded';
import { factValue, keyed, type Fact } from './grounded-rules';
import { OFFER_EXPLANATION_PROMPT } from './note-prompts';
import type { Comparison, CompareOption } from './rfq-comparison';
import type { Rfq } from './schema-rfqs';
import { rupeesOf } from './substitution-rules';

/** The most facts a note is written from; the lines past them are said to be left out. */
export const MAX_COMPARISON_FACTS = 80;

const PROBLEM_WORDS: Record<string, string> = {
  offer_withdrawn: 'the offer was withdrawn',
  location_closed: 'its location is closed',
  seller_ineligible: 'the supplier cannot sell now',
  variant_unavailable: 'the product is not on sale',
  below_minimum: 'the quantity is below its minimum',
  above_maximum: 'the quantity is above its maximum',
  out_of_stock: 'it is out of stock',
  tax_rate_missing: 'its tax rate is not known',
  not_serviceable: 'it does not deliver to the site',
};
const AVAILABILITY_WORDS = {
  in_stock: 'in stock for the quantity',
  short: 'less stock than the quantity',
  untracked: 'stock not tracked',
} as const;
const FRESHNESS_WORDS = {
  untracked: null,
  unconfirmed: 'the stock count is not confirmed',
  confirmed: 'the stock count is confirmed',
  stale: 'the stock count is old',
} as const;

/** India's date: a bid that stands until 02:00 IST on the 5th stands until the 5th. */
const day = istDate;

/** "Supplier A", "Supplier B", … in the order the comparison first shows each. */
export const supplierLetter = (index: number) =>
  `Supplier ${index < 26 ? String.fromCharCode(65 + index) : String(index + 1)}`;

function optionText(lineNo: number, letter: string, unit: string, o: CompareOption, now: Date) {
  const parts = [
    `${rupeesOf(BigInt(o.answer.unitPricePaise))} per ${unit} before GST`,
    o.goodsPaise === null
      ? 'the total with GST is not known'
      : `${rupeesOf(o.goodsPaise)} for the line with GST`,
    `delivery by ${o.answer.deliveryBy}`,
    o.expired || o.bid.validUntil <= now
      ? `the bid expired on ${day(o.bid.validUntil)}`
      : `the bid stands until ${day(o.bid.validUntil)}`,
    ...(o.originCity ? [`ships from "${factValue(o.originCity, 40)}"`] : []),
    AVAILABILITY_WORDS[o.availability],
    ...(o.stockFreshness && FRESHNESS_WORDS[o.stockFreshness]
      ? [FRESHNESS_WORDS[o.stockFreshness]!]
      : []),
  ];
  const why = [
    ...(o.bid.status !== 'submitted' ? [`the bid is ${o.bid.status}`] : []),
    ...o.problems.map((p) => PROBLEM_WORDS[p] ?? 'it cannot be bought now'),
  ];
  const chosen = o.choosable
    ? 'it can be chosen'
    : `it cannot be chosen${why.length > 0 ? `: ${why.join(', ')}` : ''}`;
  return `Line ${lineNo}, ${letter} (bid version ${o.bid.version}, last changed ${day(o.bid.updatedAt)}): ${parts.join('; ')}; ${chosen}.`;
}

/**
 * A1: the comparison as facts. Every bid's answer to every line, what a supplier did not answer
 * (missing evidence is said), and what the figures assume. `names` gives each supplier's name for
 * the citation's label only.
 */
export function comparisonFacts(
  rfq: Pick<Rfq, 'id'>,
  comparison: Pick<Comparison, 'lines'>,
  names: ReadonlyMap<string, string>,
  now: Date,
): Fact[] {
  const sellers = [
    ...new Set(comparison.lines.flatMap((l) => l.options.map((o) => o.bid.sellerOrgId))),
  ];
  const letterOf = new Map(sellers.map((id, i) => [id, supplierLetter(i)]));
  const facts: Omit<Fact, 'key'>[] = [];
  let covered = 0;
  for (const { line, options } of comparison.lines) {
    const unit = factValue(line.unit ?? 'unit', 20);
    const lineSource = {
      kind: 'rfq_line' as const,
      id: `${rfq.id}:${line.lineNo}`,
      label: line.description,
      at: null,
    };
    const lineFacts: Omit<Fact, 'key'>[] = [
      {
        text: `Line ${line.lineNo} asks for ${line.quantity} ${unit} of "${factValue(line.description)}".`,
        source: lineSource,
      },
    ];
    for (const o of options) {
      lineFacts.push({
        text: optionText(line.lineNo, letterOf.get(o.bid.sellerOrgId)!, unit, o, now),
        source: {
          kind: 'rfq_bid',
          id: o.bid.id,
          label: names.get(o.bid.sellerOrgId) ?? 'A supplier',
          at: o.bid.updatedAt,
        },
      });
    }
    const answered = new Set(options.map((o) => o.bid.sellerOrgId));
    const silent = sellers.filter((id) => !answered.has(id)).map((id) => letterOf.get(id)!);
    if (options.length === 0) {
      lineFacts.push({ text: `Line ${line.lineNo} has no bid.`, source: lineSource });
    } else if (silent.length > 0) {
      lineFacts.push({
        text: `Line ${line.lineNo} was not answered by ${silent.join(', ')}.`,
        source: lineSource,
      });
    }
    // Two places are kept for the assumptions below.
    if (facts.length + lineFacts.length > MAX_COMPARISON_FACTS - 2) break;
    facts.push(...lineFacts);
    covered += 1;
  }
  if (covered === 0) return [];
  if (covered < comparison.lines.length) {
    facts.push({
      text: `Only the first ${covered} lines are covered here; the comparison shows them all.`,
      source: { kind: 'assumption', id: null, label: 'Lines covered', at: now },
    });
  }
  facts.push({
    text: `Freight is not in these figures: it is priced when a combination of bids is chosen. The figures are as the bids stood on ${day(now)}.`,
    source: { kind: 'assumption', id: null, label: 'What the figures leave out', at: now },
  });
  return keyed(facts);
}

export function createOfferExplanations(deps: {
  clock: Clock;
  settings: SettingsReader;
  ai?: AiDrafts | undefined;
  rfqs: { ofAccess(access: BoqAccess, id: string, need: 'read'): Promise<Rfq> };
  comparison: { compare(rfq: Rfq): Promise<Comparison> };
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
}) {
  const { clock, settings, ai } = deps;
  return {
    /** §3.2: the note over the RFQ's comparison for its readers, or why there is none (A7). */
    async note(access: BoqAccess, rfqId: string, onUngrounded?: OnUngrounded): Promise<Note> {
      const rfq = await deps.rfqs.ofAccess(access, rfqId, 'read');
      const now = clock.now();
      const scope = rfq.buyerOrgId ? `party:${rfq.buyerOrgId}` : undefined;
      if (!settings.at(ASSIST_OFFER_EXPLANATIONS, now, scope)) {
        return { ok: false, reason: 'disabled' };
      }
      const seen = await deps.comparison.compare(rfq);
      if (!seen.lines.some((l) => l.options.length > 0)) {
        return { ok: false, reason: 'nothing_to_explain' };
      }
      const names = await deps.names(
        seen.lines.flatMap((l) => l.options.map((o) => o.bid.sellerOrgId)),
      );
      return groundedNote(ai, OFFER_EXPLANATION_PROMPT, comparisonFacts(rfq, seen, names, now), {
        caller: {
          orgKey: rfq.buyerOrgId ?? `user:${access.customerId}`,
          actorRef: access.customerId,
          subjectRef: rfq.id,
        },
        maxPoints: settings.at(ASSIST_NOTE_POINTS),
        onUngrounded,
      });
    },
  };
}

export type OfferExplanations = ReturnType<typeof createOfferExplanations>;

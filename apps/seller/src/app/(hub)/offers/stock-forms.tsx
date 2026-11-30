// The manual stock correction path's forms (offers.md §3.1, plan TD-08c): the one-tap
// "Confirm this count" (the offer page and each "Count again" row of the offers list) and the
// offer page's "Adjust stock" panel. Each form is rendered with its own Idempotency-Key, kept across
// a resubmit of that form, and the moment the page read the offer (`shownAt`), so a count never
// writes over a sale, return or newer count recorded since. Owners only, on tracked stock at one of
// the seller's pickup addresses; the pages decide when to show them.
import { randomUUID } from 'node:crypto';
import {
  Actions,
  FIELD_ROW,
  FORM,
  Field,
  HINT,
  HUB_CONTROL,
  Panel,
  cn,
  hubCta,
} from '../../../components/ds';
import { ADJUST_KINDS, KIND_WORDS, REASON_MAX, REASON_MIN } from '../../../lib/adjustments';
import { count } from '../../../lib/format';
import { freshnessState } from '../../../lib/offers';
import type { OfferView } from '../../../lib/types';
import { adjustStock, confirmCount } from './stock-actions';

type Offer = Pick<
  OfferView,
  'id' | 'title' | 'sku' | 'stock' | 'locationId' | 'stockFreshness' | 'stockCounted'
>;

/** Whether an owner can correct this offer's stock by hand: tracked, at a pickup address. */
export const adjustable = (offer: Pick<OfferView, 'stock' | 'locationId'>, isOwner: boolean) =>
  isOwner && offer.stock.tracked && offer.locationId !== null;

/** The offers list's narrowing, carried so the way back keeps it. */
export interface ListNarrowing {
  location?: string | undefined;
  q?: string | undefined;
  low?: boolean | undefined;
  count?: boolean | undefined;
}

function ListFields({ list }: { list: ListNarrowing }) {
  return (
    <>
      <input type="hidden" name="from" value="list" />
      <input type="hidden" name="location" value={list.location ?? ''} />
      <input type="hidden" name="q" value={list.q ?? ''} />
      <input type="hidden" name="low" value={list.low ? '1' : ''} />
      <input type="hidden" name="count" value={list.count ? '1' : ''} />
    </>
  );
}

/**
 * One tap: the units on hand the page showed are right as of when it read them. The button's
 * name says which offer and how many, for a screen reader in a table of rows.
 */
export function ConfirmCountForm({
  offer,
  shownAt,
  list,
  className,
}: {
  offer: Offer;
  shownAt: string;
  /** On the offers list: the narrowing to go back to. */
  list?: ListNarrowing | undefined;
  className?: string | undefined;
}) {
  const onHand = offer.stock.onHand;
  const which = list ? ` of ${offer.title || offer.sku}` : '';
  return (
    <form action={confirmCount} className={className}>
      <input type="hidden" name="offerId" value={offer.id} />
      <input type="hidden" name="idempotencyKey" value={randomUUID()} />
      <input type="hidden" name="onHand" value={String(onHand)} />
      <input type="hidden" name="shownAt" value={shownAt} />
      {list ? <ListFields list={list} /> : null}
      <button type="submit" className={hubCta('outline', 'sm')}>
        Confirm this count
        <span className="sr-only">{`${which}: ${count(onHand)} on hand`}</span>
      </button>
    </form>
  );
}

/** Units received, damaged or lost, or counted, with the owner's reason. */
function AdjustForm({ offer, shownAt }: { offer: Offer; shownAt: string }) {
  return (
    <form action={adjustStock} aria-label="Record a stock change" className={FORM}>
      <input type="hidden" name="offerId" value={offer.id} />
      <input type="hidden" name="idempotencyKey" value={randomUUID()} />
      <input type="hidden" name="shownAt" value={shownAt} />
      <div className={FIELD_ROW}>
        <Field
          label="What happened"
          hint="Received adds units; damaged or lost takes them off; counted sets the units on hand."
        >
          <select name="kind" required defaultValue="received" className={HUB_CONTROL}>
            {ADJUST_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_WORDS[kind]}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Units"
          hint="Received or damaged: how many. Counted: all on hand now, held ones included."
        >
          <input
            name="quantity"
            inputMode="numeric"
            required
            autoComplete="off"
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <Field
        label="Reason"
        hint={`${REASON_MIN} to ${REASON_MAX} characters, kept with the movement. For example: delivery from the factory, invoice 4411.`}
      >
        <textarea
          name="reason"
          required
          minLength={REASON_MIN}
          maxLength={REASON_MAX}
          rows={2}
          className={cn(HUB_CONTROL, 'min-h-20')}
        />
      </Field>
      <Actions>
        <button type="submit" className={hubCta('brand')}>
          Record the change
        </button>
      </Actions>
    </form>
  );
}

/** The count as the panel says it: on hand, the held part, and how buyers see it. */
const countLine = (onHand: number, held: number, freshness: string | undefined) =>
  [
    `${count(onHand)} on hand`,
    held > 0 ? `, ${count(held)} of them held for checkouts` : '',
    freshness ? ` · ${freshness}` : '',
    '. Still right? Confirm it so buyers see it as counted today.',
  ].join('');

/**
 * The offer page's panel: the count as buyers see it with its one-tap confirmation, then the
 * form. When the seller's system comes back, its counts taken before these changes are kept out
 * (stale); later ones apply as usual.
 */
export function AdjustPanel({ offer, shownAt }: { offer: Offer; shownAt: string }) {
  const fresh = freshnessState(offer);
  const { onHand, reserved: held } = offer.stock;
  return (
    <Panel
      id="adjust"
      title="Adjust stock"
      lede="When your own system is down, or stock moves outside it: record what came in, what was damaged or lost, or what you counted. Each change keeps its reason."
    >
      <div className="flex flex-col items-start gap-2">
        <p className={HINT}>{countLine(onHand, held, fresh?.label)}</p>
        <ConfirmCountForm offer={offer} shownAt={shownAt} />
      </div>
      <AdjustForm offer={offer} shownAt={shownAt} />
    </Panel>
  );
}

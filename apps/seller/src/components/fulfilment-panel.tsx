// One order's fulfilment in Seller Hub (supplier-fulfilment.md F1, F5 to F7; plan TD-09): the
// site's own facts and how the goods are handled there, what is open with our team, and the
// seller's reports: packed, a delay, a failed attempt of its own delivery, and extra charges the
// buyer approves before anything is owed. Members read; owners act.
import {
  markPacked,
  proposeExtra,
  reportAttempt,
  reportDelay,
  withdrawExtra,
} from '../app/(hub)/fulfilment-actions';
import {
  ATTEMPT_OUTCOMES,
  ATTEMPT_TEXT,
  EXTRA_KINDS,
  EXTRA_KIND_TEXT,
  EXTRA_STATUS_TEXT,
  exceptionLine,
  fulfilmentSteps,
  siteFacts,
  UNLOADING_TEXT,
  type OrderFulfilment,
} from '../lib/fulfilment';
import { day, moment, rupees } from '../lib/format';
import { promiseBounds } from '../lib/orders';
import { LINE, LINES } from './desk';
import {
  Disclosure,
  FIELD,
  Facts,
  HINT,
  HUB_CONTROL,
  Muted,
  Panel,
  STEP_FORM,
  SUB_TITLE,
  hubCta,
} from './ds';

const VEHICLE_WORDS: Record<string, string> = {
  two_wheeler: 'a two-wheeler',
  three_wheeler: 'a three-wheeler',
  mini_truck: 'a mini truck',
  pickup_truck: 'a pickup truck',
  truck: 'a truck',
};

function OrderId({ id }: { id: string }) {
  return <input type="hidden" name="orderId" value={id} />;
}

/** The site's facts and the handling agreed, as a facts list. */
function handlingFacts(fulfilment: OrderFulfilment) {
  const { handling, site } = fulfilment;
  return [
    { key: 'handling', label: 'Unloading agreed', value: UNLOADING_TEXT[handling.unloading] },
    ...(site ? siteFacts(site) : []),
    ...(handling.vehicleClass && handling.vehicleFits === false
      ? [
          {
            key: 'fit',
            label: 'Vehicle',
            value: `The carrier sends ${VEHICLE_WORDS[handling.vehicleClass]}, larger than the site says reaches it. Our team checks with the buyer.`,
          },
        ]
      : []),
    ...(fulfilment.packedAt
      ? [{ key: 'packed', label: 'Packed', value: moment(fulfilment.packedAt) }]
      : []),
    ...(fulfilment.expectedDate
      ? [
          {
            key: 'expected',
            label: 'You now expect',
            value: `${day(fulfilment.expectedDate)}${
              fulfilment.delayReason ? `: ${fulfilment.delayReason}` : ''
            }`,
          },
        ]
      : []),
  ];
}

export function FulfilmentPanel({
  order,
  fulfilment,
  isOwner,
  now,
}: {
  order: { id: string; status: string; deliveryMode: string; promisedDate: string | null };
  fulfilment: OrderFulfilment;
  isOwner: boolean;
  now: Date;
}) {
  const steps = fulfilmentSteps(order, fulfilment, isOwner);
  const bounds = promiseBounds(now);
  const extras = fulfilment.extras;
  return (
    <Panel id="fulfilment" title="Site and fulfilment">
      <Facts items={handlingFacts(fulfilment)} />
      {!fulfilment.site ? (
        <Muted>
          The buyer has not described this site. Ask the site contact about access before you load.
        </Muted>
      ) : null}
      {fulfilment.exceptions.length > 0 ? (
        <>
          <h3 className={SUB_TITLE}>Open with our team</h3>
          <ul className={LINES} aria-label="Open with our team">
            {fulfilment.exceptions.map((e) => (
              <li key={e.id} className={LINE}>
                {exceptionLine(e)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {steps.pack ? (
        <form action={markPacked} className={STEP_FORM}>
          <OrderId id={order.id} />
          <button type="submit" className={hubCta('outline')}>
            Mark as packed
          </button>
        </form>
      ) : null}
      {steps.delay ? (
        <Disclosure summary="Report a delay">
          <form action={reportDelay} className={STEP_FORM}>
            <OrderId id={order.id} />
            <input type="hidden" name="promisedDate" value={order.promisedDate ?? ''} />
            <label className={FIELD}>
              <span>The day you now expect to deliver</span>
              <input
                type="date"
                name="expectedDate"
                min={bounds.min}
                max={bounds.max}
                required
                className={HUB_CONTROL}
              />
            </label>
            <label className={FIELD}>
              <span>Why</span>
              <input name="reason" minLength={3} maxLength={500} required className={HUB_CONTROL} />
            </label>
            <span className={HINT}>
              The buyer is told the new date. The order stays late against the date you promised.
            </span>
            <button type="submit" className={hubCta('outline')}>
              Tell the buyer of the delay
            </button>
          </form>
        </Disclosure>
      ) : null}
      {steps.attempt ? (
        <Disclosure summary="A delivery attempt failed">
          <form action={reportAttempt} className={STEP_FORM}>
            <OrderId id={order.id} />
            <label className={FIELD}>
              <span>What happened</span>
              <select name="outcome" required className={HUB_CONTROL}>
                {ATTEMPT_OUTCOMES.map((outcome) => (
                  <option key={outcome} value={outcome}>
                    {ATTEMPT_TEXT[outcome]}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>When, and what you found</span>
              <input name="note" minLength={3} maxLength={500} required className={HUB_CONTROL} />
            </label>
            <span className={HINT}>
              The buyer is told, and our team arranges the delivery again with them.
            </span>
            <button type="submit" className={hubCta('outline')}>
              Report the failed attempt
            </button>
          </form>
        </Disclosure>
      ) : null}
      {extras.length > 0 || steps.extra ? <h3 className={SUB_TITLE}>Extra charges</h3> : null}
      {extras.length > 0 ? (
        <ul className={LINES} aria-label="Extra charges">
          {extras.map((extra) => (
            <li key={extra.id} className={LINE}>
              {EXTRA_KIND_TEXT[extra.kind]}, {rupees(extra.amountPaise)} before GST:{' '}
              {EXTRA_STATUS_TEXT[extra.status]}. {extra.reason}
              {extra.status === 'proposed' && isOwner ? (
                <form action={withdrawExtra} className="mt-2">
                  <OrderId id={order.id} />
                  <input type="hidden" name="extraId" value={extra.id} />
                  <button type="submit" className={hubCta('outline', 'sm')}>
                    Withdraw this charge
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {steps.extra ? (
        <Disclosure summary="Ask the buyer for an extra charge">
          <form action={proposeExtra} className={STEP_FORM}>
            <OrderId id={order.id} />
            <label className={FIELD}>
              <span>What for</span>
              <select name="kind" required className={HUB_CONTROL}>
                {EXTRA_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {EXTRA_KIND_TEXT[kind]}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>Amount in rupees, before GST</span>
              <input name="amount" inputMode="decimal" required className={HUB_CONTROL} />
            </label>
            <label className={FIELD}>
              <span>Why it was not in the price</span>
              <input name="reason" minLength={3} maxLength={500} required className={HUB_CONTROL} />
            </label>
            <span className={HINT}>
              What was agreed at checkout does not change. Nothing is owed for this unless the buyer
              approves it.
            </span>
            <button type="submit" className={hubCta('outline')}>
              Ask the buyer
            </button>
          </form>
        </Disclosure>
      ) : null}
    </Panel>
  );
}

// How an order comes, as its buyer chose (docs/design/buyer-transport.md T13–T15; TD-30): the way,
// the vehicle to send and the earliest slot, the carriage at the supplier's own rate, and a buyer's
// ask to change it, which the supplier agrees to or declines with a note. Left out when the order
// was placed without a choice.
import { agreeTransportChange, declineTransportChange } from '../app/(hub)/transport-actions';
import { openAsk, orderTransportLines, type OrderTransport } from '../lib/transport';
import { Actions, Field, FORM, HINT, HUB_CONTROL, Muted, Panel, hubCta } from './ds';

export function TransportPanel({
  orderId,
  view,
}: {
  orderId: string;
  view: OrderTransport | null;
}) {
  if (!view) return null;
  const ask = openAsk(view);
  return (
    <Panel id="transport" title="Transport chosen">
      {orderTransportLines(view).map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
      {ask ? (
        <form className={FORM}>
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="changeId" value={ask.id} />
          <Field label="Your note to the buyer (optional)">
            <input className={HUB_CONTROL} name="note" maxLength={300} />
          </Field>
          <p className={HINT}>
            Agreeing changes how the order comes; the freight the buyer paid stays as it is.
          </p>
          <Actions>
            <button
              type="submit"
              formAction={agreeTransportChange}
              className={hubCta('brand', 'md')}
            >
              Agree
            </button>
            <button
              type="submit"
              formAction={declineTransportChange}
              className={hubCta('outline', 'md')}
            >
              Decline
            </button>
          </Actions>
        </form>
      ) : null}
    </Panel>
  );
}

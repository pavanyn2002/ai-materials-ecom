// Sending one's own delivery in parts and what the buyer received (goods-receiving.md R1, R2, R5,
// R8; plan TD-10): each line's ordered, sent, accepted at the site and still to make good; the
// parts sent with their delivery; for an owner, a form to send the next part (quantities, batch,
// vehicle, e-way bill), to prove a part's delivery, and to close what will not be sent. The
// buyer's receipts show quantities and decisions only, never who received them or their photos.
import { randomUUID } from 'node:crypto';
import { closeRest, partDelivered, sendPart } from '../app/(hub)/parts-actions';
import { moment } from '../lib/format';
import { MAX_PROOF_PHOTOS } from '../lib/orders';
import { leftToSend, mayCloseRest, maySendPart, type SellerReceiving } from '../lib/receiving';
import { FIELD, HUB_CONTROL, Muted, Panel, STEP_FORM, SUB_TITLE, hubCta } from './ds';
import { PhotoPicker } from './photo-picker';
import { ReceiverFields, VehicleFields } from './handover-panel';
import { DeliveryCodeField } from './delivery-code-field';
import { challanHref } from '../lib/delivery-code';

export function PartsPanel({
  view,
  status,
  isOwner,
}: {
  view: SellerReceiving;
  status: string;
  isOwner: boolean;
}) {
  const left = leftToSend(view);
  const shipments = view.parts.filter((p) => p.kind === 'shipment');
  const closure = view.parts.find((p) => p.kind === 'closure');
  return (
    <Panel id="parts" title="Parts and what the buyer received">
      <ul className="flex flex-col gap-1 text-sm">
        {view.lines.map((l) => (
          <li key={l.lineNo}>
            {l.description}: {l.ordered} ordered, {l.dispatched} sent, {l.accepted} accepted at the
            site
            {l.held > 0 ? `, ${l.held} held for inspection` : ''}
            {l.short + l.damaged + l.rejected > 0
              ? `, ${l.short + l.damaged + l.rejected} short, damaged or rejected`
              : ''}
            {l.notShipped > 0 ? `, ${l.notShipped} not to be sent` : ''}
            {l.spec.state === 'waiting' || l.spec.state === 'substituted'
              ? '. Waiting for the buyer’s sample or specification approval'
              : l.spec.state === 'approved' && l.spec.batch
                ? `. Approved batch ${l.spec.batch}`
                : ''}
          </li>
        ))}
      </ul>
      {view.moneyHeld ? (
        <Muted>
          Your payment for this order waits while the buyer holds goods for inspection or a shortage
          is open with our team.
        </Muted>
      ) : null}
      {shipments.map((p) => (
        <div key={p.id} className="flex flex-col gap-2">
          <h3 className={SUB_TITLE}>
            Part {p.seq}, sent {moment(p.createdAt)}
            {p.deliveredAt ? `, delivered ${moment(p.deliveredAt)}` : ''}
          </h3>
          <p className="text-sm">
            {p.lines
              .map((l) => `${l.quantity} of line ${l.lineNo}${l.batch ? ` (${l.batch})` : ''}`)
              .join(', ')}
          </p>
          {/* own-delivery.md C4 (FG-14): the part's delivery challan, to print and send with it. */}
          <p className="text-sm">
            <a href={challanHref(view.orderId, p.id)} target="_blank" rel="noopener">
              Print the delivery challan for part {p.seq}
            </a>
          </p>
          {isOwner && !p.deliveredAt && status === 'dispatched' ? (
            <form action={partDelivered} className={STEP_FORM}>
              <input type="hidden" name="orderId" value={view.orderId} />
              <input type="hidden" name="dispatchId" value={p.id} />
              <PhotoPicker
                label={`Photos of this part at the site (1 to ${MAX_PROOF_PHOTOS})`}
                max={MAX_PROOF_PHOTOS}
              />
              <label className={FIELD}>
                <span>Who received it</span>
                <input name="receivedBy" maxLength={100} required className={HUB_CONTROL} />
              </label>
              <ReceiverFields />
              <DeliveryCodeField />
              <button type="submit" className={hubCta('outline')}>
                Mark part {p.seq} as delivered
              </button>
            </form>
          ) : null}
        </div>
      ))}
      {closure ? <Muted>The rest was closed: {closure.reason}</Muted> : null}
      {isOwner && maySendPart(view, status) ? (
        <form action={sendPart} className={STEP_FORM}>
          <h3 className={SUB_TITLE}>Send a part</h3>
          <input type="hidden" name="orderId" value={view.orderId} />
          <input type="hidden" name="lineNos" value={left.map((l) => l.lineNo).join(',')} />
          {/* M4: the key from when the form was shown, so a double submit sends the part once. */}
          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
          {left.map((l) => (
            <div key={l.lineNo} className="flex flex-wrap gap-3">
              <label className={FIELD}>
                <span>
                  {l.description} ({l.left} left)
                </span>
                <input
                  name={`line-${l.lineNo}`}
                  type="number"
                  min={0}
                  max={l.left}
                  step={1}
                  inputMode="numeric"
                  className={HUB_CONTROL}
                />
              </label>
              <label className={FIELD}>
                <span>Batch, lot or shade</span>
                <input name={`batch-${l.lineNo}`} maxLength={60} className={HUB_CONTROL} />
              </label>
            </div>
          ))}
          <label className={FIELD}>
            <span>Vehicle number</span>
            <input name="vehicleNumber" maxLength={15} className={HUB_CONTROL} />
          </label>
          <label className={FIELD}>
            <span>E-way bill number (for a part above the threshold)</span>
            <input
              name="ewayBillNumber"
              inputMode="numeric"
              maxLength={12}
              className={HUB_CONTROL}
            />
          </label>
          <VehicleFields />
          <button type="submit" className={hubCta('brand')}>
            Send this part
          </button>
        </form>
      ) : null}
      {isOwner && mayCloseRest(view, status) ? (
        <form action={closeRest} className={STEP_FORM}>
          <h3 className={SUB_TITLE}>Will not send the rest</h3>
          <input type="hidden" name="orderId" value={view.orderId} />
          <label className={FIELD}>
            <span>Why</span>
            <input name="reason" minLength={3} maxLength={500} required className={HUB_CONTROL} />
          </label>
          <button type="submit" className={hubCta('outline')}>
            Close the rest
          </button>
        </form>
      ) : null}
    </Panel>
  );
}

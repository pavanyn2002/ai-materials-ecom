// What arrived of one seller's part of an order (docs/design/goods-receiving.md R3 to R10;
// plan TD-10): each line's ordered, sent, accepted, held, not accepted and still to come; the
// deliveries; a form for each delivery not yet received (counted, damaged, rejected, held, its
// batch and a weighbridge ticket); every receipt with its corrections; and, for one who may
// decide them, held goods to accept or reject. Shown once something has left the seller. FS-02:
// for one who receives, each current receipt corrected as a new version with its reason (R4).
import { randomUUID } from 'node:crypto';
import {
  correctReceipt,
  inspectReceipt,
  recordReceipt,
} from '../../app/account/(signed-in)/orders/receiving-actions';
import { accountReceiving } from '../../i18n/messages/account-receiving';
import { serverT } from '../../i18n/server';
import { moment } from '../../lib/account/format';
import {
  correctionDefaults,
  heldLines,
  toReceive,
  type ReceivingLineView,
  type ReceivingNotice,
  type ReceivingView,
} from '../../lib/account/receiving';
import { CONTROL, FIELD, cta } from '../ds/styles';
import { Actions, FIELD_ROW_3, FORM, Notice, Panel, SUBHEAD, TABLE, TableBox } from './ds';

/** Whose page it is: the hidden fields every form here carries. */
export type ReceivingPlace = { checkoutId: string } | { orgId: string };

const OK: readonly ReceivingNotice[] = ['received', 'inspected', 'corrected'];

/** M4: each form carries its own key from when it was shown, so a double submit sends once. */
function Once() {
  return <input type="hidden" name="idempotencyKey" value={randomUUID()} />;
}

function Place({ place, orderId }: { place: ReceivingPlace; orderId: string }) {
  return (
    <>
      <input type="hidden" name="orderId" value={orderId} />
      {'orgId' in place ? (
        <input type="hidden" name="orgId" value={place.orgId} />
      ) : (
        <input type="hidden" name="checkoutId" value={place.checkoutId} />
      )}
    </>
  );
}

/** R4: a current receipt's figures as they should have been, with why; filled in as recorded. */
function CorrectReceipt({
  receipt,
  place,
  orderId,
  item,
}: {
  receipt: ReceivingView['receipts'][number];
  place: ReceivingPlace;
  orderId: string;
  item: (lineNo: number) => string;
}) {
  const t = serverT(accountReceiving);
  const shown = correctionDefaults(receipt);
  return (
    <details className="min-w-0">
      <summary className="text-sm font-medium text-ink">{t('correctTitle')}</summary>
      <form action={correctReceipt} className={`${FORM} mt-3`}>
        <Place place={place} orderId={orderId} />
        <Once />
        <input type="hidden" name="receiptId" value={receipt.id} />
        <input type="hidden" name="lineNos" value={shown.lines.map((l) => l.lineNo).join(',')} />
        <p className="text-sm text-ink-muted">{t('correctHint')}</p>
        <label className={FIELD}>
          <span>{t('receivedAt')}</span>
          <input
            className={CONTROL}
            type="datetime-local"
            name="receivedAt"
            defaultValue={shown.receivedAt}
          />
        </label>
        {shown.lines.map((l) => (
          <fieldset key={l.lineNo} className="flex min-w-0 flex-col gap-3">
            <legend className="text-sm font-semibold text-ink">{item(l.lineNo)}</legend>
            <div className={FIELD_ROW_3}>
              {(['counted', 'damaged', 'rejected', 'held'] as const).map((name) => (
                <label key={name} className={FIELD}>
                  <span>{t(name)}</span>
                  <input
                    className={CONTROL}
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    name={`line-${l.lineNo}-${name}`}
                    defaultValue={l[name]}
                  />
                </label>
              ))}
              <label className={FIELD}>
                <span>{t('batch')}</span>
                <input
                  className={CONTROL}
                  name={`line-${l.lineNo}-batch`}
                  maxLength={60}
                  defaultValue={l.batch}
                />
              </label>
              {(['gross', 'tare', 'ticket'] as const).map((name) =>
                l[name] ? (
                  <label key={name} className={FIELD}>
                    <span>{t(name)}</span>
                    <input
                      className={CONTROL}
                      name={`line-${l.lineNo}-${name}`}
                      inputMode={name === 'ticket' ? 'text' : 'decimal'}
                      maxLength={60}
                      defaultValue={l[name]}
                    />
                  </label>
                ) : null,
              )}
            </div>
          </fieldset>
        ))}
        <label className={FIELD}>
          <span>{t('correctReason')}</span>
          <textarea
            className={CONTROL}
            name="reason"
            required
            minLength={3}
            maxLength={500}
            rows={2}
          />
        </label>
        <Actions>
          <button type="submit" className={cta('outline', 'md')}>
            {t('correct')}
          </button>
        </Actions>
      </form>
    </details>
  );
}

export function OrderReceiving({
  view,
  place,
  canReceive,
  canInspect,
  notice,
}: {
  view: ReceivingView;
  place: ReceivingPlace;
  canReceive: boolean;
  canInspect: boolean;
  notice: ReceivingNotice | null;
}) {
  const t = serverT(accountReceiving);
  if (!view.lines.some((l) => l.dispatched > 0) && view.parts.length === 0) return null;
  const item = (lineNo: number) =>
    view.lines.find((l) => l.lineNo === lineNo)?.description ?? String(lineNo);
  const spec = (line: ReceivingLineView) =>
    line.spec.state === 'approved'
      ? line.spec.batch
        ? t('specApprovedBatch', { batch: line.spec.batch })
        : t('specApproved')
      : line.spec.state === 'waiting'
        ? t('specWaiting')
        : line.spec.state === 'substituted'
          ? t('specSubstituted')
          : null;
  const arrivals = canReceive ? toReceive(view) : [];
  return (
    <Panel id={`receiving-${view.orderId}`} title={t('title')}>
      {notice ? (
        <Notice tone={OK.includes(notice) ? 'success' : 'danger'}>{t(notice)}</Notice>
      ) : null}
      <p className="text-sm text-ink-muted">{t('lede')}</p>
      {view.moneyHeld ? <Notice tone="info">{t('moneyHeld')}</Notice> : null}
      <TableBox label={t('title')}>
        <table className={TABLE.table}>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                {t('colItem')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colOrdered')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colSent')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colAccepted')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colHeld')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colNotAccepted')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colOpen')}
              </th>
            </tr>
          </thead>
          <tbody>
            {view.lines.map((line) => (
              <tr key={line.lineNo}>
                <th scope="row" className={`${TABLE.rowHead} break-words`}>
                  {line.description}
                  {spec(line) ? (
                    <span className="block text-xs text-ink-muted">{spec(line)}</span>
                  ) : null}
                  {line.notShipped > 0 ? (
                    <span className="block text-xs text-ink-muted">
                      {t('notShipped', { n: line.notShipped })}
                    </span>
                  ) : null}
                </th>
                <td className={TABLE.td}>{line.ordered}</td>
                <td className={TABLE.td}>{line.dispatched}</td>
                <td className={TABLE.td}>{line.accepted}</td>
                <td className={TABLE.td}>{line.held}</td>
                <td className={TABLE.td}>{line.short + line.damaged + line.rejected}</td>
                <td className={TABLE.td}>{line.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
      {view.parts
        .filter((p) => p.kind === 'shipment')
        .map((p) => (
          <p key={p.id} className="text-sm text-ink">
            {t('partTitle', { n: p.seq })}: {t('partSent', { date: moment(p.createdAt) })}
            {p.deliveredAt ? ` · ${t('partDelivered', { date: moment(p.deliveredAt) })}` : ''}
          </p>
        ))}
      {arrivals.map((arrival) => (
        <form key={arrival.dispatchId ?? 'whole'} action={recordReceipt} className={FORM}>
          <h3 className={SUBHEAD}>
            {arrival.seq ? t('partTitle', { n: arrival.seq }) : t('wholeTitle')}: {t('recordTitle')}
          </h3>
          <Place place={place} orderId={view.orderId} />
          <Once />
          {arrival.dispatchId ? (
            <input type="hidden" name="dispatchId" value={arrival.dispatchId} />
          ) : null}
          <input
            type="hidden"
            name="lineNos"
            value={arrival.lines.map((l) => l.lineNo).join(',')}
          />
          <label className={FIELD}>
            <span>{t('receivedAt')}</span>
            <input className={CONTROL} type="datetime-local" name="receivedAt" />
          </label>
          <p className="text-sm text-ink-muted">{t('acceptedNote')}</p>
          {arrival.lines.map((l) => (
            <fieldset key={l.lineNo} className="flex min-w-0 flex-col gap-3">
              <legend className="text-sm font-semibold text-ink">
                {t('lineSent', { item: item(l.lineNo), n: l.quantity })}
              </legend>
              <div className={FIELD_ROW_3}>
                {(['counted', 'damaged', 'rejected', 'held'] as const).map((name) => (
                  <label key={name} className={FIELD}>
                    <span>{t(name)}</span>
                    <input
                      className={CONTROL}
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      name={`line-${l.lineNo}-${name}`}
                      defaultValue={name === 'counted' ? l.quantity : 0}
                    />
                  </label>
                ))}
                <label className={FIELD}>
                  <span>{t('batch')}</span>
                  <input className={CONTROL} name={`line-${l.lineNo}-batch`} maxLength={60} />
                </label>
              </div>
              <details>
                <summary className="text-sm text-ink">{t('weighbridge')}</summary>
                <div className={FIELD_ROW_3}>
                  {(['gross', 'tare', 'ticket'] as const).map((name) => (
                    <label key={name} className={FIELD}>
                      <span>{t(name)}</span>
                      <input
                        className={CONTROL}
                        name={`line-${l.lineNo}-${name}`}
                        inputMode={name === 'ticket' ? 'text' : 'decimal'}
                        maxLength={60}
                      />
                    </label>
                  ))}
                </div>
              </details>
            </fieldset>
          ))}
          <Actions>
            <button type="submit" className={cta('brand', 'md')}>
              {t('record')}
            </button>
          </Actions>
        </form>
      ))}
      {view.receipts.map((receipt) => (
        <div
          key={receipt.id}
          className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3"
        >
          <h3 className={SUBHEAD}>
            {receipt.version === 1
              ? t('receiptTitle')
              : t('correctionTitle', { version: receipt.version })}{' '}
            · {moment(receipt.receivedAt)}
          </h3>
          {!receipt.current ? <p className="text-sm text-ink-muted">{t('replaced')}</p> : null}
          <ul className="flex flex-col gap-1 text-sm text-ink">
            {receipt.lines.map((l) => (
              <li key={l.lineNo}>
                {t('receiptLine', {
                  item: item(l.lineNo),
                  counted: l.counted,
                  accepted: l.accepted,
                  damaged: l.damaged,
                  rejected: l.rejected,
                  held: l.held,
                  short: l.short,
                })}
              </li>
            ))}
          </ul>
          {canReceive && receipt.current ? (
            <CorrectReceipt receipt={receipt} place={place} orderId={view.orderId} item={item} />
          ) : null}
          {canInspect
            ? heldLines(receipt).map((held) => (
                <form key={held.lineNo} action={inspectReceipt} className={FORM}>
                  <h4 className="text-sm font-semibold text-ink">
                    {t('inspectTitle')}:{' '}
                    {t('inspectLine', { item: item(held.lineNo), n: held.held })}
                  </h4>
                  <Place place={place} orderId={view.orderId} />
                  <Once />
                  <input type="hidden" name="receiptId" value={receipt.id} />
                  <input type="hidden" name="lineNo" value={held.lineNo} />
                  <div className={FIELD_ROW_3}>
                    <label className={FIELD}>
                      <span>{t('quantity')}</span>
                      <input
                        className={CONTROL}
                        type="number"
                        min={1}
                        max={held.held}
                        name="quantity"
                        defaultValue={held.held}
                      />
                    </label>
                    <label className={FIELD}>
                      <span>{t('decision')}</span>
                      <select className={CONTROL} name="decision" defaultValue="accept">
                        <option value="accept">{t('accept')}</option>
                        <option value="reject">{t('reject')}</option>
                      </select>
                    </label>
                    <label className={FIELD}>
                      <span>{t('note')}</span>
                      <input
                        className={CONTROL}
                        name="note"
                        minLength={3}
                        maxLength={500}
                        required
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input type="checkbox" name="certificateChecked" />
                    {t('certificateChecked')}
                  </label>
                  <Actions>
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t('decide')}
                    </button>
                  </Actions>
                </form>
              ))
            : null}
        </div>
      ))}
    </Panel>
  );
}

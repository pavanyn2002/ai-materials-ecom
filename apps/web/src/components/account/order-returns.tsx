// Returns and credits of one seller's part of an order (docs/design/returns.md R1 to R7; plan
// TD-11): each return and credit with its state, who agreed to it, the seller's answer and
// inspection and a refund being sent again; what is left to return or credit, line by line; and
// the form that asks a credit for goods that never arrived. Shown once there is a return or
// something to credit.
import { creditShortfall } from '../../app/account/(signed-in)/orders/returns-actions';
import { accountReturns } from '../../i18n/messages/account-returns';
import { requestLocale, serverT } from '../../i18n/server';
import { moment, rupees } from '../../lib/account/format';
import { returnStatusText } from '../../lib/account/orders';
import {
  creditableLines,
  showsReturns,
  type OrderReturnsView,
  type ReturnsNotice,
  type ReturnView,
} from '../../lib/account/returns';
import { CONTROL, FIELD, cta } from '../ds/styles';
import { Actions, FIELD_ROW_3, FORM, Notice, Panel, QUOTE, SUBHEAD, TABLE, TableBox } from './ds';

const OK: readonly ReturnsNotice[] = ['credited'];

function ReturnItem({ row, item }: { row: ReturnView; item: (lineNo: number) => string }) {
  const t = serverT(accountReturns);
  const locale = requestLocale();
  const lines = row.lines
    .map((l) => t('lineItem', { n: l.quantity, item: item(l.lineNo) }))
    .join(', ');
  const authorised =
    row.authorisedAs === 'policy'
      ? t('authorisedPolicy')
      : row.authorisedAs === 'supplier'
        ? t('authorisedSupplier')
        : row.authorisedAs === 'ops'
          ? t('authorisedOps')
          : row.authorisedAs === 'silence'
            ? t('authorisedSilence')
            : null;
  const inspected = (row.inspection ?? []).reduce(
    (acc, l) => ({ resaleable: acc.resaleable + l.resaleable, damaged: acc.damaged + l.damaged }),
    { resaleable: 0, damaged: 0 },
  );
  return (
    <li className="flex flex-col gap-1 text-sm text-ink">
      <p className="font-semibold">
        {row.kind === 'shortfall' ? t('kindShortfall', { lines }) : t('kindReturn', { lines })}
      </p>
      <p>
        {t('status', { status: returnStatusText(row.status, locale) })} ·{' '}
        {t('refund', { amount: rupees(row.refundPaise) })}
      </p>
      {row.status === 'requested' && !row.authorisedAs && row.respondBy && !row.supplierResponse ? (
        <p>{t('waitingSeller', { when: moment(row.respondBy) })}</p>
      ) : null}
      {authorised ? <p>{authorised}</p> : null}
      {row.supplierResponse === 'refuse' && row.supplierNote ? (
        <p className={QUOTE}>{t('refused', { note: row.supplierNote })}</p>
      ) : null}
      {row.opsDecision === 'reject' && row.decisionNote ? (
        <p className={QUOTE}>{t('rejected', { note: row.decisionNote })}</p>
      ) : null}
      {row.inspectedAt ? <p>{t('inspected', inspected)}</p> : null}
      {row.objection && row.opsDecision === null ? <p>{t('objection')}</p> : null}
      {row.refundFailureCode === 'PAID_OUT' ? (
        <p>{t('refundTeam')}</p>
      ) : row.refundFailedAt && row.status === 'received' ? (
        <p>{t('refundAgain', { n: row.refundAttempt })}</p>
      ) : null}
      {row.hasCreditNote ? <p>{t('creditNote')}</p> : null}
    </li>
  );
}

export function OrderReturns({
  view,
  checkoutId,
  lines,
  notice,
}: {
  view: OrderReturnsView;
  checkoutId: string;
  /** The part's lines, for their names. */
  lines: readonly { lineNo: number; description: string }[];
  notice: ReturnsNotice | null;
}) {
  const t = serverT(accountReturns);
  if (!showsReturns(view)) return null;
  const item = (lineNo: number) =>
    lines.find((l) => l.lineNo === lineNo)?.description ?? String(lineNo);
  const credit = creditableLines(view);
  return (
    <Panel id={`returns-${view.orderId}`} title={t('title')}>
      {notice ? (
        <Notice tone={OK.includes(notice) ? 'success' : 'danger'}>{t(notice)}</Notice>
      ) : null}
      <p className="text-sm text-ink-muted">{t('lede')}</p>
      {view.returns.length > 0 ? (
        <ul className="flex flex-col gap-4">
          {view.returns.map((row) => (
            <ReturnItem key={row.id} row={row} item={item} />
          ))}
        </ul>
      ) : null}
      <h3 className={SUBHEAD}>{t('leftTitle')}</h3>
      <TableBox label={t('leftTitle')}>
        <table className={TABLE.table}>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                {t('colItem')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colReturnable')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('colCreditable')}
              </th>
            </tr>
          </thead>
          <tbody>
            {view.returnable.map((line) => (
              <tr key={line.lineNo}>
                <th scope="row" className={`${TABLE.rowHead} break-words`}>
                  {item(line.lineNo)}
                </th>
                <td className={TABLE.td}>{line.returnable}</td>
                <td className={TABLE.td}>{line.creditable}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
      {credit.length > 0 ? (
        <form action={creditShortfall} className={FORM}>
          <h3 className={SUBHEAD}>{t('creditTitle')}</h3>
          <input type="hidden" name="checkoutId" value={checkoutId} />
          <input type="hidden" name="orderId" value={view.orderId} />
          <p className="text-sm text-ink-muted">{t('creditHint')}</p>
          <div className={FIELD_ROW_3}>
            {credit.map((line) => (
              <label key={line.lineNo} className={FIELD}>
                <span>{t('creditQty', { item: item(line.lineNo), n: line.creditable })}</span>
                <input
                  className={CONTROL}
                  type="number"
                  name={`credit_${line.lineNo}`}
                  min={0}
                  max={line.creditable}
                  step={1}
                  inputMode="numeric"
                />
              </label>
            ))}
          </div>
          <label className={FIELD}>
            <span>{t('creditWhy')}</span>
            <textarea
              className={CONTROL}
              name="description"
              rows={3}
              minLength={10}
              maxLength={2000}
              required
            />
          </label>
          <Actions>
            <button type="submit" className={cta('brand', 'md')}>
              {t('creditAsk')}
            </button>
          </Actions>
        </form>
      ) : null}
    </Panel>
  );
}

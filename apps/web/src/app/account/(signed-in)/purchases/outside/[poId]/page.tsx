// One outside order (docs/design/off-platform-purchases.md §6; FG-23): its terms, state and
// totals; the draft's form, approval and issue for those who prepare and place; what each line
// ordered, received and still awaits, with the receipt form for receivers; the supplier's invoices
// (upload, AI reading, check, confirm, withdraw: TD-15's form) and the three-way match with the
// override for approvers; payments recorded with the TDS suggestion, and their void. Each form is
// offered only as the member's permissions allow; core-api decides again.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  FIELD_ROW,
  FIELD_ROW_3,
  FORM,
  Notice,
  Panel,
  StatusBadge,
  TABLE,
  TableBox,
} from '../../../../../../components/account/ds';
import { OutsideLineFields } from '../../../../../../components/account/outside-line-fields';
import { SupplierDocumentForm } from '../../../../../../components/account/supplier-document-form';
import { SupplierDocumentSteps } from '../../../../../../components/account/supplier-document-steps';
import { CONTROL, cta, FIELD, HINT } from '../../../../../../components/ds/styles';
import { hasKey } from '../../../../../../i18n/catalogue';
import { accountMatching } from '../../../../../../i18n/messages/account-matching';
import { accountSupplierDocuments } from '../../../../../../i18n/messages/account-supplier-documents';
import { tradeOutsidePurchases } from '../../../../../../i18n/messages/trade-outside-purchases';
import { getT } from '../../../../../../i18n/server';
import { day, istToday, moment, rupees } from '../../../../../../lib/account/format';
import {
  OUTSIDE_PO_ID,
  outsideHref,
  outsideOrderHref,
  PAYMENT_MODES,
  PO_TONE,
  TDS_SECTIONS,
} from '../../../../../../lib/account/outside-purchases';
import { approvalHref } from '../../../../../../lib/account/purchase-approvals';
import { documentError, documentNotice } from '../../../../../../lib/account/supplier-documents';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';
import {
  askOutsideApproval,
  endOutsideOrder,
  issueOutsideOrder,
  overrideOutsideFinding,
  recordOutsidePayment,
  recordOutsideReceipt,
  reviseOutsideOrder,
  voidOutsidePayment,
} from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeOutsidePurchases);
  return { title: t('metaTitle') };
}

type Params = Promise<{ poId: string }>;
type Search = Promise<{
  for?: string;
  notice?: string;
  error?: string;
  documents?: string;
  warning?: string;
}>;

const DOC_STATE = {
  draft: 'stateDraft',
  confirmed: 'stateConfirmed',
  withdrawn: 'stateWithdrawn',
} as const;
/** A finding's figure as people read it: units as they are, paise as rupees. */
const figure = (unit: string, value: string) =>
  unit === 'paise' && /^-?\d+$/.test(value)
    ? rupees(value)
    : unit === 'bps' && /^\d+$/.test(value)
      ? `${Number(value) / 100}%`
      : value;
/** Extra empty rows the draft's form offers beyond its lines. */
const SPARE_ROWS = 2;

export default async function OutsideOrderPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ poId }, search, t, tm, td] = await Promise.all([
    params,
    searchParams,
    getT(tradeOutsidePurchases),
    getT(accountMatching),
    getT(accountSupplierDocuments),
  ]);
  if (!search.for || !OUTSIDE_PO_ID.test(poId)) notFound();
  const customer = await requireCustomer(outsideOrderHref(search.for, poId));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const res = await api.GET('/v1/orgs/{orgId}/outside-purchase-orders/{poId}', {
    params: { path: { orgId: acting.id, poId } },
  });
  if (res.response.status === 403 || res.response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!res.data) throw new Error(`outside order failed with HTTP ${res.response.status}`);
  const view = res.data;
  const { order, may } = view;
  const orgId = acting.id;
  const notice = `notice.${search.notice ?? ''}`;
  const error = `error.${search.error ?? ''}`;
  const docNotice = documentNotice(search.documents);
  const docError = documentError(search.error);
  const told = hasKey(tradeOutsidePurchases, notice) ? t(notice) : undefined;
  const problem = docError
    ? td(`error.${docError}`)
    : search.error
      ? t(hasKey(tradeOutsidePurchases, error) ? error : 'error.GENERIC')
      : undefined;
  const shown = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="poId" value={order.id} />
      <input type="hidden" name="version" value={order.version} />
    </>
  );
  const live = order.status === 'issued' || order.status === 'closed';
  const describe = new Map(order.lines.map((l) => [l.lineNo, l]));
  const freightTotal = BigInt(order.freightPaise) + BigInt(order.freightGstPaise);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: outsideHref(orgId), label: t('backToOutside') }}
        eyebrow={t('outsideMark')}
        title={order.number ?? t('draftTitle')}
        lede={t('orderFacts', { supplier: view.supplier.name, site: order.siteName })}
      />
      <span className="flex flex-wrap items-center gap-3">
        <StatusBadge label={t(`status.${order.status}`)} tone={PO_TONE[order.status]} />
      </span>
      {told ? <Notice tone="success">{told}</Notice> : null}
      {docNotice ? <Notice tone="success">{td(`notice.${docNotice}`)}</Notice> : null}
      {search.warning === 'cash' ? <Notice tone="warning">{t('cashWarning')}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}

      <Panel id="lines" title={t('linesTitle')}>
        <TableBox label={t('linesTitle')}>
          <table className={TABLE.table}>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  {t('col.item')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('col.ordered')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('col.accepted')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('col.open')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('col.amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.lines.map((l) => {
                const line = describe.get(l.lineNo);
                return (
                  <tr key={l.lineNo}>
                    <th scope="row" className={`${TABLE.rowHead} break-words`}>
                      {line?.description}
                    </th>
                    <td className={TABLE.td}>{`${l.ordered} ${line?.unit ?? ''}`}</td>
                    <td className={TABLE.td}>{l.accepted}</td>
                    <td className={TABLE.td}>{l.open}</td>
                    <td className={TABLE.td}>{line ? rupees(line.totalPaise) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableBox>
        <dl className="grid grid-cols-2 gap-2 text-sm text-ink sm:grid-cols-4">
          <div>
            <dt className="text-ink-muted">{t('taxable')}</dt>
            <dd>{rupees(order.taxablePaise)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('gst')}</dt>
            <dd>{rupees(order.gstPaise)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('freight')}</dt>
            <dd>{rupees(freightTotal)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">{t('total')}</dt>
            <dd className="font-semibold">{rupees(order.totalPaise)}</dd>
          </div>
        </dl>
      </Panel>

      {order.status === 'draft' && (may.prepare || may.place) ? (
        <Panel id="steps" title={t('stepsTitle')} lede={t('issueLede')}>
          <div className="flex flex-wrap items-center gap-3">
            {may.prepare ? (
              <form action={askOutsideApproval}>
                {shown}
                <button type="submit" className={cta('outline', 'md')}>
                  {t('askApproval')}
                </button>
              </form>
            ) : null}
            {order.approvalId ? (
              <Link href={approvalHref(orgId, order.approvalId)} className={cta('outline', 'md')}>
                {t('approvalLink')}
              </Link>
            ) : null}
            {may.place ? (
              <form action={issueOutsideOrder}>
                {shown}
                <button type="submit" className={cta('signal', 'md')}>
                  {t('issue')}
                </button>
              </form>
            ) : null}
          </div>
        </Panel>
      ) : null}

      {order.status === 'draft' && may.prepare ? (
        <Panel id="edit" title={t('editTitle')}>
          <form action={reviseOutsideOrder} className={FORM}>
            {shown}
            <input type="hidden" name="supplierId" value={order.supplierId} />
            <input type="hidden" name="contextId" value={order.contextId} />
            <input type="hidden" name="rows" value={order.lines.length + SPARE_ROWS} />
            <p className={HINT}>{t('linesHint')}</p>
            {order.lines.map((line, n) => (
              <OutsideLineFields key={line.lineNo} n={n} line={line} />
            ))}
            {Array.from({ length: SPARE_ROWS }, (_, k) => (
              <OutsideLineFields key={`spare-${k}`} n={order.lines.length + k} />
            ))}
            <div className={FIELD_ROW_3}>
              <label className={FIELD}>
                <span>{t('freightLabel')}</span>
                <input
                  className={CONTROL}
                  name="freight"
                  inputMode="decimal"
                  defaultValue={(Number(order.freightPaise) / 100).toString()}
                />
              </label>
              <label className={FIELD}>
                <span>{t('freightGstLabel')}</span>
                <input
                  className={CONTROL}
                  name="freightGst"
                  inputMode="decimal"
                  defaultValue={(order.freightGstRateBps / 100).toString()}
                />
              </label>
              <label className={FIELD}>
                <span>{t('wantedByLabel')}</span>
                <input
                  className={CONTROL}
                  name="wantedBy"
                  type="date"
                  defaultValue={order.wantedBy ?? ''}
                />
              </label>
            </div>
            <label className={FIELD}>
              <span>{t('termsLabel')}</span>
              <textarea
                className={CONTROL}
                name="termsNote"
                rows={2}
                maxLength={1000}
                defaultValue={order.termsNote ?? ''}
              />
            </label>
            <button type="submit" className={`${cta('outline', 'md')} self-start`}>
              {t('saveChanges')}
            </button>
          </form>
        </Panel>
      ) : null}

      {order.status === 'issued' && may.receive ? (
        <Panel id="receive" title={t('receiveTitle')} lede={t('receiveLede')}>
          <form action={recordOutsideReceipt} className={FORM}>
            {shown}
            <input type="hidden" name="attempt" value={randomUUID()} />
            <input
              type="hidden"
              name="lineNos"
              value={view.lines
                .filter((l) => l.open > 0)
                .map((l) => l.lineNo)
                .join(',')}
            />
            <div className={FIELD_ROW_3}>
              <label className={FIELD}>
                <span>{t('receivedAtLabel')}</span>
                <input className={CONTROL} name="receivedAt" type="datetime-local" required />
              </label>
              <label className={FIELD}>
                <span>{t('deliveryNoteLabel')}</span>
                <input className={CONTROL} name="deliveryNote" maxLength={60} />
              </label>
              <label className={FIELD}>
                <span>{t('vehicleLabel')}</span>
                <input className={CONTROL} name="vehicleNumber" maxLength={20} />
              </label>
            </div>
            {view.lines
              .filter((l) => l.open > 0)
              .map((l) => (
                <fieldset key={l.lineNo} className="flex min-w-0 flex-col gap-3">
                  <legend className="text-sm font-semibold text-ink">
                    {describe.get(l.lineNo)?.description}
                  </legend>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {(['delivered', 'counted', 'damaged', 'rejected'] as const).map((f) => (
                      <label key={f} className={FIELD}>
                        <span>{t(`${f}Label`)}</span>
                        <input
                          className={CONTROL}
                          name={`r.${l.lineNo}.${f}`}
                          inputMode="numeric"
                        />
                      </label>
                    ))}
                    <label className={FIELD}>
                      <span>{t('batchLabel')}</span>
                      <input className={CONTROL} name={`r.${l.lineNo}.batch`} maxLength={60} />
                    </label>
                  </div>
                </fieldset>
              ))}
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('receive')}
            </button>
          </form>
        </Panel>
      ) : null}

      {view.receipts.length > 0 ? (
        <Panel id="receipts" title={t('receiptsTitle')}>
          <ul className="flex flex-col gap-2 text-sm text-ink">
            {view.receipts.map((r) => (
              <li key={r.id}>
                {t('receiptLine', { version: r.version, when: moment(r.receivedAt) })}
                {r.deliveryNote ? ` · ${r.deliveryNote}` : ''}
                {r.current ? '' : ` · ${t('replaced')}`}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {live ? (
        <Panel id="invoices" title={t('invoicesTitle')} lede={t('invoicesLede')}>
          {view.documents.length > 0 ? (
            <ul className="flex flex-col gap-2 text-sm text-ink">
              {view.documents.map((d) => (
                <li key={d.id}>
                  {tm('docCaptured', {
                    kind: tm(d.kind === 'credit_note' ? 'kindCredit' : 'kindInvoice'),
                    number: d.number,
                    date: day(d.issuedOn),
                    amount: rupees(d.totalPaise),
                    state: tm(DOC_STATE[d.status]),
                  })}
                  {d.ai ? ` · ${tm('readByAi')}` : ''}
                  {d.fileUrl ? (
                    <>
                      {' · '}
                      <a href={d.fileUrl} className="underline" target="_blank" rel="noreferrer">
                        {tm('openFile')}
                      </a>
                    </>
                  ) : null}
                  {may.receive ? (
                    <SupplierDocumentSteps doc={d} orgId={orgId} outsidePoId={order.id} />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {may.receive ? (
            <SupplierDocumentForm
              orgId={orgId}
              outsidePoId={order.id}
              lines={view.lines.map((l) => ({
                lineNo: l.lineNo,
                description: describe.get(l.lineNo)?.description ?? '',
                ordered: l.ordered,
                unit: describe.get(l.lineNo)?.unit ?? '',
              }))}
              invoices={view.documents
                .filter((d) => d.kind === 'invoice' && d.status === 'confirmed')
                .map((d) => ({ id: d.id, number: d.number }))}
              attempt={randomUUID()}
            />
          ) : null}
        </Panel>
      ) : null}

      {live ? (
        <Panel id="match" title={t('matchTitle')}>
          <p className="text-sm text-ink">{t(`match.${view.match.status}`)}</p>
          {view.match.findings.map((f) => (
            <div key={f.key} className="flex min-w-0 flex-col gap-2 text-sm text-ink">
              <p>
                <strong>{t(`finding.${f.code}`)}</strong>
                {f.unit !== 'text'
                  ? ` · ${t('findingFigures', {
                      expected: figure(f.unit, f.expected),
                      actual: figure(f.unit, f.actual),
                    })}`
                  : ''}
                {f.overridden ? ` · ${t('overridden')}` : f.blocks ? ` · ${t('blocks')}` : ''}
              </p>
              {may.approve && !f.overridden ? (
                <form action={overrideOutsideFinding} className="flex flex-wrap items-end gap-3">
                  {shown}
                  <input type="hidden" name="findingKey" value={f.key} />
                  <input type="hidden" name="fingerprint" value={f.fingerprint} />
                  <label className={FIELD}>
                    <span>{t('overrideReason')}</span>
                    <input
                      className={CONTROL}
                      name="reason"
                      required
                      minLength={3}
                      maxLength={500}
                    />
                  </label>
                  <button type="submit" className={cta('outline', 'sm')}>
                    {t('override')}
                  </button>
                </form>
              ) : null}
            </div>
          ))}
        </Panel>
      ) : null}

      {live ? (
        <Panel id="payments" title={t('paymentsTitle')} lede={t('paymentsLede')}>
          <p className="text-sm text-ink">
            {t('owedLine', {
              invoiced: rupees(view.invoicedPaise),
              settled: rupees(view.settledPaise),
              owed: rupees(view.owedPaise),
            })}
          </p>
          {view.payments.length > 0 ? (
            <ul className="flex flex-col gap-3 text-sm text-ink">
              {view.payments.map((p) => (
                <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-3">
                  <span>
                    {t('paymentLine', {
                      date: day(p.paidOn),
                      amount: rupees(p.amountPaise),
                      mode: t(`mode.${p.mode}`),
                    })}
                    {p.reference ? ` · ${p.reference}` : ''}
                    {p.tdsSection !== 'none'
                      ? ` · ${t('paymentTds', { amount: rupees(p.tdsPaise) })}`
                      : ''}
                    {p.status === 'voided' ? ` · ${t('voided')}` : ''}
                  </span>
                  {may.place && p.status === 'recorded' ? (
                    <form action={voidOutsidePayment} className="flex flex-wrap items-end gap-2">
                      {shown}
                      <input type="hidden" name="paymentId" value={p.id} />
                      <label className={FIELD}>
                        <span>{t('voidReason')}</span>
                        <input
                          className={CONTROL}
                          name="reason"
                          required
                          minLength={3}
                          maxLength={500}
                        />
                      </label>
                      <button type="submit" className={cta('outline', 'sm')}>
                        {t('void')}
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {may.place && order.status !== 'cancelled' ? (
            <form action={recordOutsidePayment} className={FORM}>
              {shown}
              <input type="hidden" name="attempt" value={randomUUID()} />
              <div className={FIELD_ROW_3}>
                <label className={FIELD}>
                  <span>{t('paidOnLabel')}</span>
                  <input
                    className={CONTROL}
                    name="paidOn"
                    type="date"
                    required
                    defaultValue={istToday()}
                  />
                </label>
                <label className={FIELD}>
                  <span>{t('amountLabel')}</span>
                  <input className={CONTROL} name="amount" inputMode="decimal" required />
                </label>
                <label className={FIELD}>
                  <span>{t('modeLabel')}</span>
                  <select className={CONTROL} name="mode" defaultValue="neft">
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`mode.${m}`)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className={FIELD_ROW_3}>
                <label className={FIELD}>
                  <span>{t('referenceLabel')}</span>
                  <input className={CONTROL} name="reference" maxLength={40} autoComplete="off" />
                </label>
                <label className={FIELD}>
                  <span>{t('tdsSectionLabel')}</span>
                  <select className={CONTROL} name="tdsSection" defaultValue="none">
                    {TDS_SECTIONS.map((s) => (
                      <option key={s} value={s}>
                        {t(`tds.${s}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={FIELD}>
                  <span>{t('tdsLabel')}</span>
                  <input className={CONTROL} name="tds" inputMode="decimal" />
                </label>
              </div>
              <p className={HINT}>
                {t('tdsHint', {
                  ytd: rupees(view.tds.yearToDatePaise),
                  suggested: rupees(view.tds.suggestedPaise),
                  section: view.tds.section,
                })}
              </p>
              <label className={FIELD}>
                <span>{t('noteLabel')}</span>
                <input className={CONTROL} name="note" maxLength={300} />
              </label>
              <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                {t('recordPayment')}
              </button>
            </form>
          ) : null}
        </Panel>
      ) : null}

      {may.place && (order.status === 'draft' || order.status === 'issued') ? (
        <Panel id="end" title={t('endTitle')} lede={t('endHint')}>
          <form action={endOutsideOrder} className={FORM}>
            {shown}
            <label className={FIELD}>
              <span>{t('reasonLabel')}</span>
              <input className={CONTROL} name="reason" required minLength={3} maxLength={500} />
            </label>
            <div className={FIELD_ROW}>
              <button type="submit" name="how" value="cancel" className={cta('outline', 'md')}>
                {t('cancel')}
              </button>
              {order.status === 'issued' ? (
                <button type="submit" name="how" value="close" className={cta('outline', 'md')}>
                  {t('close')}
                </button>
              ) : null}
            </div>
          </form>
        </Panel>
      ) : null}
    </AccountPage>
  );
}

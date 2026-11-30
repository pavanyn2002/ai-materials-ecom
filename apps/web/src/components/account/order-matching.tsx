// A business's order matched with its invoices and receipts (docs/design/invoice-matching.md §6;
// plan TD-15): the state and what it does to the supplier's payout, each line's ordered,
// received and invoiced (the platform's invoice and the supplier's own), every invoice and credit
// note with its file, each finding with its figures, what was accepted as it stands, and for an
// approver where the business allows it, the form that accepts a finding. FS-02: for one who
// receives the business's goods, confirming or withdrawing what the business recorded, and the
// form that records a supplier's invoice or credit note it was handed.
import { overrideMatchFinding } from '../../app/account/(signed-in)/purchases/matching/actions';
import { accountMatching } from '../../i18n/messages/account-matching';
import { accountSupplierDocuments } from '../../i18n/messages/account-supplier-documents';
import { serverT } from '../../i18n/server';
import { day, moment, rupees } from '../../lib/account/format';
import {
  FINDING_KEYS,
  findingValues,
  REMEDY_KEYS,
  SET_KEYS,
  STATUS_KEYS,
  type OrderMatchView,
} from '../../lib/account/matching';
import { CONTROL, FIELD, cta } from '../ds/styles';
import { FORM, Muted, Panel, SUBHEAD, TABLE, TableBox } from './ds';
import { SupplierDocumentForm } from './supplier-document-form';
import { SupplierDocumentSteps } from './supplier-document-steps';

const DOC_STATE = {
  draft: 'stateDraft',
  confirmed: 'stateConfirmed',
  withdrawn: 'stateWithdrawn',
} as const;

export function OrderMatching({
  view,
  orgId,
  record = null,
}: {
  view: OrderMatchView;
  orgId: string;
  /** For one who receives the business's goods: the capture form's idempotency key. */
  record?: { attempt: string } | null;
}) {
  const t = serverT(accountMatching);
  const say = serverT(accountSupplierDocuments);
  const remedy = REMEDY_KEYS[view.remedy];
  return (
    <>
      <Panel id="match" title={t('title')}>
        <p className="text-sm font-semibold text-ink">{t(STATUS_KEYS[view.status])}</p>
        {remedy ? <p className="text-sm text-ink">{t(remedy)}</p> : null}
        {view.purchaseOrder?.number ? (
          <Muted>
            {t('poLine', {
              number: view.purchaseOrder.number,
              revision: view.purchaseOrder.revision,
            })}
          </Muted>
        ) : null}
        <Muted>
          {view.checkedAt ? t('checkedAt', { when: moment(view.checkedAt) }) : t('notChecked')}
        </Muted>
      </Panel>
      <Panel id="match-lines" title={t('linesTitle')}>
        <TableBox label={t('linesTitle')}>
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
                  {t('colReceived')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('colIssued')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('colSupplier')}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.lines.map((l) => (
                <tr key={l.lineNo}>
                  <th scope="row" className={`${TABLE.rowHead} break-words`}>
                    {l.description}
                  </th>
                  <td className={TABLE.td}>{l.ordered}</td>
                  <td className={TABLE.td}>
                    {l.received}
                    {l.held > 0 ? ` · ${t('heldNote', { n: l.held })}` : ''}
                    {l.returned > 0 ? ` · ${t('returnedNote', { n: l.returned })}` : ''}
                  </td>
                  <td className={TABLE.td}>{l.issued ?? t('notYet')}</td>
                  <td className={TABLE.td}>{l.supplier ?? t('notYet')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      </Panel>
      {view.issued.length + view.documents.length > 0 ? (
        <Panel id="match-documents" title={t('documentsTitle')}>
          <ul className="flex flex-col gap-2 text-sm text-ink">
            {view.issued.map((i) => (
              <li key={i.id}>
                {t(i.kind === 'supply' ? 'docIssued' : 'docIssuedCredit', {
                  number: i.number,
                  amount: rupees(i.totalPaise),
                })}
              </li>
            ))}
            {view.documents.map((d) => (
              <li key={d.id}>
                {t('docCaptured', {
                  kind: t(d.kind === 'credit_note' ? 'kindCredit' : 'kindInvoice'),
                  number: d.number,
                  date: day(d.issuedOn),
                  amount: rupees(d.totalPaise),
                  state: t(DOC_STATE[d.status]),
                })}{' '}
                · {t(d.recordedSide === 'buyer' ? 'byBuyer' : 'bySupplier')}
                {d.reconciled === 'reconciled' ? ` · ${t('reconciled')}` : ''}
                {d.ai ? ` · ${t('readByAi')}` : ''}
                {d.fileUrl ? (
                  <>
                    {' · '}
                    <a href={d.fileUrl} className="underline" target="_blank" rel="noreferrer">
                      {t('openFile')}
                    </a>
                  </>
                ) : null}
                {record ? (
                  <SupplierDocumentSteps doc={d} orgId={orgId} orderId={view.orderId} />
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {record ? (
        <Panel id="record-document" title={say('formTitleOrder')} lede={say('formLedeOrder')}>
          <SupplierDocumentForm
            orgId={orgId}
            orderId={view.orderId}
            lines={view.lines.map((l) => ({
              lineNo: l.lineNo,
              description: l.description,
              ordered: l.ordered,
              unit: l.unit,
            }))}
            invoices={view.documents
              .filter((d) => d.kind === 'invoice' && d.status === 'confirmed')
              .map((d) => ({ id: d.id, number: d.number }))}
            attempt={record.attempt}
          />
        </Panel>
      ) : null}
      <Panel id="match-findings" title={t('findingsTitle')}>
        {view.findings.length === 0 ? <Muted>{t('noFindings')}</Muted> : null}
        {view.findings.map((f) => (
          <div key={f.key} className="flex flex-col gap-2 text-sm text-ink">
            <p>
              {t(FINDING_KEYS[f.code], {
                ...findingValues(f, rupees),
                set: f.set ? t(SET_KEYS[f.set]) : '',
              })}{' '}
              {f.overridden
                ? t(f.overridden.side === 'ops' ? 'overriddenOps' : 'overriddenBuyer')
                : t(f.blocks ? 'blocks' : 'informs')}
            </p>
            {view.mayOverride && !f.overridden ? (
              <form action={overrideMatchFinding} className={FORM}>
                <input type="hidden" name="orgId" value={orgId} />
                <input type="hidden" name="orderId" value={view.orderId} />
                <input type="hidden" name="findingKey" value={f.key} />
                <input type="hidden" name="fingerprint" value={f.fingerprint} />
                <label className={FIELD}>
                  <span>{t('overrideReason')}</span>
                  <textarea
                    className={CONTROL}
                    name="reason"
                    required
                    minLength={3}
                    maxLength={500}
                    rows={2}
                  />
                </label>
                <button type="submit" className={`${cta('outline', 'sm')} self-start`}>
                  {t('overrideSubmit')}
                </button>
              </form>
            ) : null}
          </div>
        ))}
        {view.overrides.length > 0 ? (
          <>
            <h3 className={SUBHEAD}>{t('overridesTitle')}</h3>
            <ul className="flex flex-col gap-1 text-sm text-ink">
              {view.overrides.map((o) => (
                <li key={o.id}>
                  {t('overrideItem', {
                    who: t(o.side === 'ops' ? 'whoOps' : 'whoBuyer'),
                    when: moment(o.decidedAt),
                    reason: o.reason ?? '',
                  })}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Panel>
    </>
  );
}

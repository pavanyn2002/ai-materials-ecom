// One e-invoice (docs/design/adaptability.md §4.4.1; ops-logistics-finance.md, FS-04): the
// invoice, its state with the IRP, its IRN and acknowledgement, its attempts and the IRP's last
// reason; for staff with `finance:einvoice:manage`, send a refused one again, or cancel a
// registered IRN within 24 hours of its acknowledgement in a dialog that says what happens.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, HINT, OpsHead, Page, RECORD_COLUMN } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, Card, Select, TextArea } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import {
  CANCEL_REASON,
  cancelUntil,
  EINVOICE_STATUS,
  einvoiceHref,
  EINVOICES,
  INVOICE_ID,
  INVOICE_KIND,
  irpOf,
  lastReason,
  mayCancel,
  mayRetry,
} from '../../../../../lib/einvoices';
import { rupees } from '../../../../../lib/money';
import { moment } from '../../../../../lib/orders';
import { can, payments, requireStaff } from '../../../../../lib/server';
import { cancelEInvoice, retryEInvoice } from '../actions';

export const metadata: Metadata = { title: 'E-invoice' };

const CANCEL = 'cancel';
const REASONS = Object.entries(CANCEL_REASON).map(([value, label]) => ({ value, label }));

export default async function EInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'payments:tax:read')) notFound();
  const { id } = await params;
  if (!INVOICE_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await payments(staff.token).GET('/v1/einvoices/{invoiceId}', {
    params: { path: { invoiceId: id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`e-invoice: HTTP ${res.response.status}`);
  const e = res.data;
  const inv = e.invoice;
  const irp = irpOf(e);
  const status = EINVOICE_STATUS[irp.status];
  const canManage = can(staff, 'finance:einvoice:manage');
  const now = new Date();
  const retry = canManage && mayRetry(e);
  const cancel = canManage && mayCancel(e, now);
  const path = einvoiceHref(inv.id);
  const closeHref = dialogHref(path, query);
  const until = cancelUntil(irp.ackAt);
  const reason = lastReason(e);
  return (
    <Page>
      <OpsHead
        back={{ href: EINVOICES, label: 'E-invoices' }}
        title={`Invoice ${inv.number}`}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={`${INVOICE_KIND[inv.kind]} · issued ${moment(inv.issuedAt)}`}
        actions={
          retry || cancel ? (
            <>
              {retry ? (
                <form action={retryEInvoice}>
                  <input type="hidden" name="invoiceId" value={inv.id} />
                  <Button type="submit">Send to the IRP again</Button>
                </form>
              ) : null}
              {cancel ? (
                <DialogLink href={dialogHref(path, query, CANCEL)} dialog={CANCEL} tone="outline">
                  Cancel the IRN
                </DialogLink>
              ) : null}
            </>
          ) : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_COLUMN}>
        <Card title="With the IRP">
          <Facts
            rows={[
              ['State', status.label],
              [
                'IRN',
                irp.irn ? (
                  <code key="i" className={CODE}>
                    {irp.irn}
                  </code>
                ) : null,
              ],
              ['Acknowledgement', irp.ackNo],
              ['Acknowledged', irp.ackAt ? moment(irp.ackAt) : null],
              ['Cancelled', irp.cancelledAt ? moment(irp.cancelledAt) : null],
              [
                'Cancel reason',
                e.cancelReason ? `${CANCEL_REASON[e.cancelReason]}: ${e.cancelRemark ?? ''}` : null,
              ],
              ['Attempts', String(e.attempts)],
              ['Next attempt', e.nextAttemptAt ? moment(e.nextAttemptAt) : null],
              ['IRP’s last reason', reason],
              ['Provider', e.provider ? `${e.provider}, schema ${e.schemaVersion ?? '—'}` : null],
            ]}
          />
          {irp.status === 'failed' ? (
            <p className={HINT}>
              A refusal is never tried again by itself. Put its cause right (the recipient’s
              registration, the platform’s address, a rate), then send it again.
            </p>
          ) : null}
          {irp.status === 'registered' && !mayCancel(e, now) ? (
            <p className={HINT}>
              More than 24 hours since the acknowledgement: the IRN cannot be cancelled. Issue a
              credit note instead.
            </p>
          ) : null}
        </Card>
        <Card title="The invoice">
          <Facts
            rows={[
              ['Number', inv.number],
              ['From', `${inv.issuerName ?? 'The platform'}, GSTIN ${inv.issuerGstin}`],
              ['To', inv.recipientName ?? inv.recipientRef],
              ['Recipient’s GSTIN', inv.recipientGstin],
              ['Recipient’s address', inv.recipientAddress],
              ['Place of supply', inv.placeOfSupply],
              ['SAC', inv.sacCode],
              ['Description', inv.description],
              ['Taxable value', rupees(inv.taxable.amountPaise)],
              ['CGST', rupees(inv.cgst.amountPaise)],
              ['SGST', rupees(inv.sgst.amountPaise)],
              ['IGST', rupees(inv.igst.amountPaise)],
              ...(inv.levies ?? []).map(
                (l) => [l.label, rupees(l.amount.amountPaise)] as [string, string],
              ),
              ['Total', rupees(inv.total.amountPaise)],
              ['Credits invoice', inv.originalInvoiceId],
            ]}
          />
        </Card>
      </div>
      {openDialog(query) === CANCEL && cancel && (
        <RouteDialog
          dialog={CANCEL}
          title={`Cancel the IRN of ${inv.number}`}
          description={`The IRP cancels the IRN${until ? ` (allowed until ${moment(until)})` : ''}. The invoice stays on record as cancelled and cannot be registered again under its number; issue a fresh invoice if one is still owed. This cannot be undone.`}
          closeHref={closeHref}
        >
          <form action={cancelEInvoice} className={DIALOG_FORM}>
            <input type="hidden" name="invoiceId" value={inv.id} />
            <Select label="Reason" name="reason" options={REASONS} required />
            <TextArea label="Remark" name="remark" required minLength={3} maxLength={100} />
            <DialogActions closeHref={closeHref} cancelLabel="Keep the IRN">
              <Button type="submit" variant="danger">
                Cancel the IRN
              </Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}

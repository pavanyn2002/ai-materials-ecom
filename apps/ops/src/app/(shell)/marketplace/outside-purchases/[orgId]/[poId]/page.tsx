// One outside order of a business, as Ops read it (docs/design/off-platform-purchases.md O-V2;
// FG-23): its lines and totals, what was received, the supplier's invoices and the match, and the
// payments the business recorded with their TDS. Read only.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../../../components/ds';
import { ErrorState } from '../../../../../../components/kit';
import { rupees } from '../../../../../../lib/money';
import {
  FINDING,
  MATCH_STATUS,
  ORG_ID,
  OUTSIDE_PO_ID,
  OUTSIDE_STATUS,
  PAYMENT_MODE,
} from '../../../../../../lib/outside-purchases';
import { can, coreApi, requireStaff } from '../../../../../../lib/server';

export const metadata: Metadata = { title: 'Outside order' };

export default async function OutsideOrderPage({
  params,
}: {
  params: Promise<{ orgId: string; poId: string }>;
}) {
  const { orgId, poId } = await params;
  if (!ORG_ID.test(orgId) || !OUTSIDE_PO_ID.test(poId)) notFound();
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const res = await coreApi(staff.token)
    .GET('/admin/orgs/{orgId}/outside-purchase-orders/{poId}', {
      params: { path: { orgId, poId } },
    })
    .catch(() => null);
  if (res?.response.status === 404) notFound();
  const v = res?.data;
  if (!v) {
    return (
      <Page>
        <OpsHead title="Outside order" />
        <ErrorState title="The order did not load" body="Refresh the page in a moment." />
      </Page>
    );
  }
  const { order } = v;
  const names = new Map(order.lines.map((l) => [l.lineNo, l]));
  return (
    <Page>
      <OpsHead
        title={order.number ?? 'Draft outside order'}
        lede={`${OUTSIDE_STATUS[order.status]} · to ${v.supplier.name} for ${order.siteName} · ${rupees(order.totalPaise)}`}
      />
      <p className={HINT}>
        <code className={CODE}>{order.id}</code> ·{' '}
        <Link href={`/marketplace/outside-purchases/${orgId}`} className={ROW_LINK}>
          The business’s outside purchases
        </Link>
        {v.supplier.gstin ? ` · Supplier GSTIN ${v.supplier.gstin}` : ' · Supplier without a GSTIN'}
      </p>
      <ListCard id="lines" title="Lines">
        <ul className="flex flex-col gap-2 p-5 text-sm">
          {v.lines.map((l) => (
            <li key={l.lineNo}>
              {names.get(l.lineNo)?.description}: ordered {l.ordered}, accepted {l.accepted}, still
              to come {l.open} · {rupees(names.get(l.lineNo)?.totalPaise ?? '0')}
            </li>
          ))}
        </ul>
      </ListCard>
      <ListCard
        id="match"
        title={`Invoices and match: ${MATCH_STATUS[v.match.status] ?? v.match.status}`}
      >
        <ul className="flex flex-col gap-2 p-5 text-sm">
          {v.documents.map((d) => (
            <li key={d.id}>
              {d.kind === 'credit_note' ? 'Credit note' : 'Invoice'} {d.number} · {d.issuedOn} ·{' '}
              {rupees(d.totalPaise)} · {d.status}
            </li>
          ))}
          {v.match.findings.map((f) => (
            <li key={f.key}>
              {FINDING[f.code] ?? f.code}: expected {f.expected}, billed {f.actual}
              {f.overridden ? ' · accepted by the business' : f.blocks ? ' · holds payments' : ''}
            </li>
          ))}
        </ul>
      </ListCard>
      <ListCard id="payments" title="Payments recorded">
        <ul className="flex flex-col gap-2 p-5 text-sm">
          <li>
            Invoiced {rupees(v.invoicedPaise)} · settled {rupees(v.settledPaise)} · still owed{' '}
            {rupees(v.owedPaise)}
          </li>
          {v.payments.map((p) => (
            <li key={p.id}>
              {p.paidOn} · {rupees(p.amountPaise)} · {PAYMENT_MODE[p.mode] ?? p.mode}
              {p.reference ? ` · ${p.reference}` : ''}
              {p.tdsSection !== 'none' ? ` · TDS ${p.tdsSection} ${rupees(p.tdsPaise)}` : ''}
              {p.status === 'voided' ? ' · voided' : ''}
            </li>
          ))}
        </ul>
      </ListCard>
    </Page>
  );
}

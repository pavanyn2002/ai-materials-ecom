import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, buttonLink } from '../../../../components/kit';
import { HOLD_STATUS, isRef, statusOf } from '../../../../lib/finance';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { can, payments, requireStaff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import { HoldsQueue, type HoldRow } from './queue';

export const metadata: Metadata = { title: 'Holds' };

const PURPOSE: Record<string, string> = {
  order: 'Materials order',
  milestone: 'Project milestone',
  quick_job: 'Quick job',
  payment_link: 'Payment link',
  enquiry_booking: 'Enquiry booking',
  inspection: 'Site inspection fee',
  design_fee: 'Design fee',
};

export default async function HoldsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'payments:hold:read')) notFound();
  const query = await searchParams;
  const customerRef = one(query.customerRef)?.trim() ?? '';
  const purposeRef = one(query.purposeRef)?.trim() ?? '';
  const badFilter = (customerRef && !isRef(customerRef)) || (purposeRef && !isRef(purposeRef));
  const filter = badFilter
    ? {}
    : { ...(customerRef ? { customerRef } : {}), ...(purposeRef ? { purposeRef } : {}) };
  const api = payments(staff.token);
  // Each read is the newest 200; disputed holds are read on their own so none drop off the list.
  const [all, disputed] = await Promise.all([
    api.GET('/v1/holds', { params: { query: filter } }),
    api.GET('/v1/holds', { params: { query: { ...filter, disputed: 'true' } } }),
  ]);
  if (!all.data) throw new Error(`holds: HTTP ${all.response.status}`);
  if (!disputed.data) throw new Error(`disputed holds: HTTP ${disputed.response.status}`);
  const byId = new Map([...disputed.data.holds, ...all.data.holds].map((h) => [h.id, h]));
  // Customers by name where the viewer may read names (FI-07); it never rejects, and it looks up
  // only so many people a page, so the rest show their ids.
  const names = await peopleNames(
    staff,
    [...byId.values()].map((h) => h.customerRef),
  );
  const rows: HoldRow[] = [...byId.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((hold) => {
      const status = statusOf(HOLD_STATUS, hold.status);
      return {
        id: hold.id,
        status: hold.status,
        statusLabel: status.label,
        tone: status.tone,
        disputed: hold.disputed,
        disputeRef: hold.disputeRef,
        customerRef: hold.customerRef,
        customerName: names.get(hold.customerRef) ?? null,
        purpose: PURPOSE[hold.purpose] ?? hold.purpose,
        purposeRef: hold.purposeRef,
        amount: rupees(hold.amount.amountPaise),
        refunded: rupees(hold.refunded.amountPaise),
        created: moment(hold.createdAt),
        autoRelease: hold.autoReleaseAt ? moment(hold.autoReleaseAt) : null,
        autoReleaseError: hold.autoReleaseError,
      };
    });
  const filtered = Object.keys(filter).length > 0;
  return (
    <Page>
      <OpsHead
        title="Holds"
        lede="Customers’ money held at the payment aggregator for an order, a milestone or a job, newest first. Open one to refund it or mark it disputed."
      />
      <Flash notice={one(query.notice)} error={badFilter ? 'form' : one(query.error)} />
      <form
        data-ds
        method="get"
        aria-label="Filter holds"
        className="flex flex-wrap items-end gap-3 rounded-container border border-border bg-surface px-5 py-3 shadow-xs"
      >
        <Input
          label="Customer"
          name="customerRef"
          defaultValue={customerRef}
          placeholder="usr_…"
          fieldClassName="w-full sm:w-56"
        />
        <Input
          label="Order, milestone or job"
          name="purposeRef"
          defaultValue={purposeRef}
          placeholder="mor_…, ms_…"
          fieldClassName="w-full sm:w-56"
        />
        <Button type="submit">Filter</Button>
        {filtered && (
          <Link href="/finance/holds" className={buttonLink('ghost')}>
            Clear
          </Link>
        )}
      </form>
      <HoldsQueue rows={rows} />
    </Page>
  );
}

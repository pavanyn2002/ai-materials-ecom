// Finance › Set-offs (docs/design/money-edges.md M2, §6; FG-12): buyers refunded from the
// platform's money after the payee was paid out, each payee's debt recovered from its next
// payouts. Open ones by default, the others by status; one payee's with what it still owes. Two
// Finance people write one off (finance:set_off:write_off), as a payout retry.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, Select, buttonLink } from '../../../../components/kit';
import { isRef, statusOf } from '../../../../lib/finance';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { can, payments, requireStaff } from '../../../../lib/server';
import {
  SET_OFF_STATUS,
  STATUS_OPTIONS,
  statusFilter,
  WRITE_OFF_PERMISSION,
  writeOffFor,
  writeOffState,
} from '../../../../lib/set-offs';
import { SetOffsQueue, type SetOffRow } from './queue';

export const metadata: Metadata = { title: 'Set-offs' };

export default async function SetOffsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'payments:hold:read')) notFound();
  const query = await searchParams;
  const payeeRef = one(query.payeeRef)?.trim() ?? '';
  const typedStatus = one(query.status)?.trim() ?? '';
  const status = statusFilter(typedStatus);
  const badFilter = (payeeRef !== '' && !isRef(payeeRef)) || status === 'invalid';
  const filter = {
    ...(payeeRef && !badFilter ? { payeeRef } : {}),
    ...(status && status !== 'invalid' ? { status } : {}),
  };
  const mayWriteOff = can(staff, WRITE_OFF_PERMISSION);
  const res = await payments(staff.token).GET('/v1/set-offs', { params: { query: filter } });
  if (!res.data) throw new Error(`set-offs: HTTP ${res.response.status}`);
  const rows: SetOffRow[] = [...res.data.setOffs]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((setOff) => {
      const state = statusOf(SET_OFF_STATUS, setOff.status);
      return {
        id: setOff.id,
        status: setOff.status,
        statusLabel: state.label,
        tone: state.tone,
        payeeRef: setOff.payeeRef,
        payeeKind: setOff.payeeKind,
        holdId: setOff.holdId,
        refundId: setOff.refundId,
        reason: setOff.reason,
        amount: rupees(setOff.amount.amountPaise),
        recovered: rupees(setOff.recovered.amountPaise),
        writtenOff: rupees(setOff.writtenOff.amountPaise),
        outstanding: rupees(setOff.outstanding.amountPaise),
        writeOff: writeOffFor(setOff, staff.userId, mayWriteOff),
        writeOffState: writeOffState(setOff, moment),
        writeOffRequestedBy: setOff.writeOffRequestedBy,
        writeOffNote: setOff.writeOffNote,
        created: moment(setOff.createdAt),
      };
    });
  const owed = res.data.outstanding;
  const filtered = payeeRef !== '' || typedStatus !== '';
  return (
    <Page>
      <OpsHead
        title="Set-offs"
        lede="Buyers refunded from our own money after their order’s payee was paid out. What each payee owes back comes off its next payouts. When it cannot be recovered, ask to write it off; a second Finance person approves."
        counts={[
          ...(owed
            ? [{ key: 'owed', value: rupees(owed.amountPaise), label: `still owed by ${payeeRef}` }]
            : []),
          {
            key: 'write-offs',
            value: rows.filter((row) => row.writeOff === 'decide').length,
            label: 'write-offs for you to approve',
          },
        ]}
      />
      <Flash notice={one(query.notice)} error={badFilter ? 'form' : one(query.error)} />
      <form
        data-ds
        method="get"
        aria-label="Filter set-offs"
        className="flex flex-wrap items-end gap-3 rounded-container border border-border bg-surface px-5 py-3 shadow-xs"
      >
        <Select
          label="Status"
          name="status"
          defaultValue={typedStatus || 'open'}
          options={STATUS_OPTIONS}
          fieldClassName="w-full sm:w-56"
        />
        <Input
          label="Payee"
          name="payeeRef"
          defaultValue={payeeRef}
          placeholder="org_…"
          fieldClassName="w-full sm:w-56"
        />
        <Button type="submit">Filter</Button>
        {filtered && (
          <Link href="/finance/set-offs" className={buttonLink('ghost')}>
            Clear
          </Link>
        )}
      </form>
      <SetOffsQueue rows={rows} />
    </Page>
  );
}

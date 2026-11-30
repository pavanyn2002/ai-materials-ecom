// The ledger export: every posting in a period as CSV, for Tally or Zoho's CSV mappers.
// In the admin's look (TF-UI-40): the period and the download in one card.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Card, Input } from '../../../../components/kit';
import { istDay } from '../../../../lib/finance';
import { can, requireStaff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'Ledger export' };

export default async function ExportPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'ledger:export')) notFound();
  const query = await searchParams;
  const now = new Date();
  return (
    <Page>
      <OpsHead
        title="Ledger export"
        lede="Every posting in a period as CSV, one line per posting: entry, India date, account, debit and credit in rupees, party, source and memo. It imports into Tally or Zoho through their CSV mappers, and each account’s net equals the change in its balance."
      />
      <Flash error={one(query.error)} />
      <Card title="Download" description="India days, both included; at most a year.">
        <form
          method="get"
          action="/api/finance/export"
          className="grid grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap"
        >
          <Input
            label="From"
            name="from"
            type="date"
            required
            defaultValue={istDay(now, -30)}
            max={istDay(now)}
            fieldClassName="sm:w-48"
          />
          <Input
            label="To"
            name="to"
            type="date"
            required
            defaultValue={istDay(now)}
            fieldClassName="sm:w-48"
          />
          <Button type="submit" className="w-fit">
            Download CSV
          </Button>
        </form>
      </Card>
    </Page>
  );
}

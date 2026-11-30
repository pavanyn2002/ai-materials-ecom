// The referral programme (growth.md §1, §2, G6): what customer and vendor referrals and trade
// points give, and its version. Everyone with growth:read sees it; growth:manage saves a new
// version, which applies to referrals and earnings from then on.
// In the admin's record look (TF-UI-40): its version in the head's counts, the form or the
// values in the main column, what it gives in a side column from a wide screen.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HINT, OpsHead, Page, RECORD_COLUMN, RECORD_LAYOUT } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Card, ErrorState } from '../../../../../components/kit';
import { versionText } from '../../../../../lib/growth';
import { errorCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { GrowthTabs } from '../tabs';
import { ProgrammeFacts, ProgrammeForm, ProgrammeSummary } from './parts';

export const metadata: Metadata = { title: 'Referral programme' };

export default async function ProgrammePage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'growth:read')) notFound();
  const query = await searchParams;
  const { data, error } = await coreApi(staff.token).GET('/admin/growth/settings');
  const canManage = can(staff, 'growth:manage');
  // The version alone, no label: the e2e suite reads the counts' text as `versionText`.
  const counts = data ? [{ key: 'version', value: versionText(data.version), label: null }] : [];
  return (
    <Page>
      <GrowthTabs current="programme" />
      <OpsHead
        title="Referral programme"
        lede="What referrals and trade points give. Every reward is a single-use coupon the platform funds, and points only ever become such a coupon: never cash. Each save is a new version; referrals and points already made keep the terms they had."
        counts={counts}
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (error ? errorCode(error) : undefined)}
      />
      {!data ? (
        <Card>
          <ErrorState
            title="The programme did not load"
            body="Nothing was changed. Refresh to try again."
          />
        </Card>
      ) : (
        <div className={RECORD_LAYOUT}>
          <div className={RECORD_COLUMN}>
            {canManage ? (
              <Card
                title="Change the programme"
                description="Amounts in rupees; points and months as whole numbers."
              >
                <ProgrammeForm programme={data} />
              </Card>
            ) : (
              <Card title="The programme now">
                <ProgrammeFacts programme={data} />
                <p className={HINT}>Your role can see the programme but not change it.</p>
              </Card>
            )}
          </div>
          <aside className={RECORD_COLUMN} aria-label="What it gives">
            <Card title="What it gives now">
              <ProgrammeSummary programme={data} />
            </Card>
          </aside>
        </div>
      )}
    </Page>
  );
}

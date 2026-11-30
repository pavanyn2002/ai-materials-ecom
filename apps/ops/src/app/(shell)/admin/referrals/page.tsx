// Referrals (growth.md §1 to §4): who joined with whose code, what qualified them and what they
// got, flagged ones waiting for Ops first. Everyone with growth:read sees them; growth:manage
// approves a flagged one or voids one not yet rewarded.
// In the admin's look (TF-UI-40): the referrals in a list card, its states as tabs over it.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HINT, ListCard, OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { EmptyState, ErrorState } from '../../../../components/kit';
import { TabLinks } from '../../../../components/tab-links';
import {
  LIST_LIMIT,
  needsReview,
  statusOf,
  viewOf,
  viewRows,
  VIEWS,
  type View,
} from '../../../../lib/growth';
import { errorCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { ReferralsTable } from './parts';
import { GrowthTabs } from './tabs';

export const metadata: Metadata = { title: 'Referrals' };

const TABS = VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  href: view.key === 'all' ? '/admin/referrals' : `/admin/referrals?status=${view.key}`,
}));

const EMPTY: Record<View, string> = {
  all: 'A referral appears here once someone joins with a customer’s, trade account’s or vendor’s code.',
  flagged:
    'Nothing waits for Ops. A referral is flagged when its referrer passed the review threshold (Settings › Growth).',
  attributed: 'None is waiting for its first qualifying order or job.',
  qualified: 'None is qualified and waiting for Ops.',
  rewarded: 'None has been rewarded yet.',
  void: 'None has been voided.',
};

export default async function ReferralsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'growth:read')) notFound();
  const query = await searchParams;
  const view = viewOf(one(query.status));
  const status = statusOf(view);
  const api = coreApi(staff.token);
  // The flagged count reads the qualified ones, unless the view already did.
  const [res, qualified] = await Promise.all([
    api.GET('/admin/growth/referrals', { params: { query: status ? { status } : {} } }),
    status === 'qualified'
      ? null
      : api.GET('/admin/growth/referrals', { params: { query: { status: 'qualified' } } }),
  ]);
  const listed = res.data?.referrals ?? [];
  const flagged = (qualified ? qualified.data?.referrals : listed)?.filter(needsReview).length;
  const rows = viewRows(view, listed);
  return (
    <Page>
      <GrowthTabs current="referrals" />
      <OpsHead
        title="Referrals"
        lede="People, trade accounts and vendors who joined with someone’s referral code. A referral qualifies once the referred party’s first marketplace order is released to its sellers, or a new vendor’s first job is paid out, and is then rewarded with coupons the platform funds, or points for trade accounts. A referrer past the review threshold set in Settings › Growth is flagged, and those referrals wait for Ops to approve or void."
        counts={
          flagged !== undefined
            ? [{ key: 'flagged', value: flagged, label: 'flagged for Ops' }]
            : []
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (res.error ? errorCode(res.error) : undefined)}
      />
      <ListCard
        toolbar={<TabLinks label="Referrals by state" tabs={TABS} current={view} />}
        footer={
          listed.length >= LIST_LIMIT ? (
            <p className={HINT}>
              The newest {LIST_LIMIT} are shown.
              {view === 'all' && ' Choose a state above to see older ones.'}
            </p>
          ) : undefined
        }
      >
        {!res.data ? (
          <ErrorState
            title="Referrals did not load"
            body="Nothing was changed. Refresh to try again."
          />
        ) : rows.length === 0 ? (
          <EmptyState title="No referrals here" body={EMPTY[view]} />
        ) : (
          <ReferralsTable
            referrals={rows}
            view={view}
            permissions={staff.permissions}
            canManage={can(staff, 'growth:manage')}
          />
        )}
      </ListCard>
    </Page>
  );
}

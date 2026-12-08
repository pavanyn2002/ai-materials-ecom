// A party's record (R1-41) in the admin's look (TF-UI-30): its head with its state, the
// application and its checks in the main column, the decisions in a side column on a wide screen.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '../../../../../components/auto-refresh';
import {
  cn,
  CODE,
  Muted,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { CustomFieldsSection } from '../../../../../components/custom-fields';
import { Badge, Card, EmptyState } from '../../../../../components/kit';
import {
  allowedDecisions,
  hasTradeTier,
  KIND_LABEL,
  PARTY_STATUS,
  payoutAccountInFlight,
  scopedChecks,
} from '../../../../../lib/network';
import { periodOf } from '../../../../../lib/scorecard';
import { can, coreApi, edition, requireStaff, type Staff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import {
  ApplicationFacts,
  ChecksCard,
  EligibilityCard,
  LicencesCard,
  WarningsCard,
} from './sections';
import { DecisionForm, TradeTierCard, WarningForm } from './forms';
import { SubmitCard } from './submit-card';
import { ScorecardCard } from './scorecard';

export const metadata: Metadata = { title: 'Vendor or seller' };

const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

const BACK = { href: '/queues/network', label: 'Vendors & sellers' };

/**
 * A vendor's scorecard (vendor-scorecards.md): the live window, or the month `period` names, and
 * its monthly snapshots. Null when core-api cannot give it; the page shows the rest.
 */
async function scorecardOf(staff: Staff, orgId: string, period: string | null) {
  const api = coreApi(staff.token);
  const [view, history] = await Promise.all([
    api.GET('/admin/network/parties/{orgId}/scorecard', {
      params: { path: { orgId }, query: period ? { period } : {} },
    }),
    api.GET('/admin/network/parties/{orgId}/scorecard/history', { params: { path: { orgId } } }),
  ]);
  if (!view.data) return null;
  return { ...view.data, history: history.data?.periods ?? [] };
}

export default async function PartyPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string }>;
  searchParams: SearchParams;
}) {
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  if (!can(staff, 'network:read')) notFound();
  const { orgId } = await params;
  if (!ORG_ID.test(orgId)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/network/parties/{orgId}', {
    params: { path: { orgId } },
  });
  if (res.response.status === 404) {
    return (
      <Page>
        <p className="text-sm">
          <Link href={BACK.href} className={ROW_LINK}>
            ← {BACK.label}
          </Link>
        </p>
        <Card>
          <EmptyState
            title="Not in the network"
            body={`Organisation ${orgId} has not applied as a vendor, seller or trade buyer.`}
          />
        </Card>
      </Page>
    );
  }
  if (!res.data) throw new Error(`network party: HTTP ${res.response.status}`);
  const { party, eligibility, warnings, knownTiers, tradeSpend90dPaise, tradeTierNote } = res.data;
  const checks = scopedChecks(res.data);
  const status = PARTY_STATUS[party.status];
  const canManage = can(staff, 'network:manage');
  const decisions = allowedDecisions(party.status);
  const scorecard =
    party.kind === 'vendor' ? await scorecardOf(staff, orgId, periodOf(one(query.period))) : null;
  // Checked team members, and whoever wrote a warning or left a record out, by name where the
  // viewer may read names (FI-15); it never rejects, and the ids show instead.
  const names = await peopleNames(staff, [
    ...checks.map((c) => c.memberUserId),
    ...warnings.map((w) => w.createdBy),
    ...(scorecard?.exclusions ?? []).map((x) => x.createdBy),
  ]);
  return (
    <Page>
      <OpsHead
        back={BACK}
        title={party.legalName}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {KIND_LABEL[party.kind]} · <code className={CODE}>{party.orgId}</code>
            {party.kind === 'vendor' ? (
              <>
                {/* TX-04 (labour-hiring.md): the vendor's labour hiring, read only. */}
                {' · '}
                <Link href={`/queues/network/${party.orgId}/labour`} className={ROW_LINK}>
                  Labour hiring
                </Link>
              </>
            ) : null}
            {party.kind !== 'seller' &&
            can(staff, 'commerce:read') &&
            // A vendor's outside purchases are a link to the store (editions.md §5 L17).
            (party.kind === 'vendor' ? parts['link.vendorOutsidePurchases'] : parts.commerce) ? (
              <>
                {/* FG-23 (off-platform-purchases.md O-V2): its outside purchases, read only. */}
                {' · '}
                <Link href={`/marketplace/outside-purchases/${party.orgId}`} className={ROW_LINK}>
                  Outside purchases
                </Link>
              </>
            ) : null}
            {party.kind === 'seller' ? (
              <>
                {/* TD-18 (supplier-statements.md): the supplier's account and figures. */}
                {' · '}
                <Link href={`/marketplace/suppliers/${party.orgId}`} className={ROW_LINK}>
                  Account and performance
                </Link>
              </>
            ) : null}
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {/* The aggregator activates a created payout account by itself: read again until it does. */}
      {payoutAccountInFlight(party) && <AutoRefresh />}
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="Application">
            <ApplicationFacts party={party} />
          </Card>
          {/* FS-05: Ops submit a draft on the party's behalf. */}
          {canManage && party.status === 'draft' ? <SubmitCard orgId={party.orgId} /> : null}
          <EligibilityCard eligibility={eligibility} />
          {hasTradeTier(party.kind) && (
            <TradeTierCard
              orgId={party.orgId}
              tier={party.tradeTier}
              tiers={knownTiers}
              spendPaise={tradeSpend90dPaise}
              note={tradeTierNote}
              canChange={canManage && party.status === 'verified'}
            />
          )}
          {(party.kind === 'vendor' || checks.length > 0) && (
            <ChecksCard orgId={party.orgId} checks={checks} canManage={canManage} names={names} />
          )}
          {(party.kind === 'vendor' || res.data.licences.length > 0) && (
            <LicencesCard
              orgId={party.orgId}
              licences={res.data.licences}
              missing={res.data.licencesMissing}
              canManage={canManage}
            />
          )}
          <WarningsCard warnings={warnings} names={names} />
          {party.kind === 'vendor' &&
            (scorecard ? (
              <ScorecardCard
                orgId={party.orgId}
                scorecard={scorecard.scorecard}
                exclusions={scorecard.exclusions}
                history={scorecard.history}
                canManage={canManage}
                names={names}
              />
            ) : (
              <Card title="Operational scorecard">
                <Muted>
                  That month has no snapshot, or the scorecard cannot be read now.{' '}
                  <Link href={`/queues/network/${orgId}#scorecard`} className={ROW_LINK}>
                    See the live scorecard
                  </Link>
                  .
                </Muted>
              </Card>
            ))}
          {res.data.documents.length > 0 && (
            <Card title="Documents sent on WhatsApp">
              <Muted>
                Photos the applicant sent with the application they started on WhatsApp. Kept 30
                days; opening one is recorded.
              </Muted>
              <ul
                className="flex flex-col divide-y divide-border text-sm"
                aria-label="Documents sent on WhatsApp"
              >
                {res.data.documents.map((d, i) => (
                  <li key={d.mediaId} className="py-2 first:pt-0 last:pb-0">
                    <a
                      href={`/files/${d.mediaId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={ROW_LINK}
                    >
                      Document {i + 1} ({d.contentType === 'application/pdf' ? 'PDF' : 'photo'})
                    </a>{' '}
                    <span className="text-ink-muted">received {d.at.slice(0, 10)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <CustomFieldsSection
            staff={staff}
            recordType="network_parties"
            recordId={orgId}
            returnTo={`/queues/network/${orgId}`}
          />
        </div>
        <aside aria-label="Decisions" className={cn(RECORD_COLUMN, 'xl:sticky xl:top-6')}>
          {canManage ? (
            <>
              {decisions.length > 0 ? (
                <DecisionForm
                  orgId={party.orgId}
                  decisions={decisions}
                  panNameMismatch={party.panNameMatch === false}
                  tiers={party.kind === 'trade_buyer' ? knownTiers : undefined}
                  tier={party.tradeTier}
                />
              ) : (
                <Card title="Decide">
                  <Muted>A draft has no decision to take: the party submits it for review.</Muted>
                </Card>
              )}
              <WarningForm orgId={party.orgId} />
            </>
          ) : (
            <Card title="Decide">
              <Muted>Your role can see this party but not decide on it.</Muted>
            </Card>
          )}
        </aside>
      </div>
    </Page>
  );
}

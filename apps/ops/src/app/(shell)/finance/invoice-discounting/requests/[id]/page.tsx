// One request for an advance, read by Finance (lender-financing.md §4, §6; milestone-discounting.md
// §7; FG-11): what was offered and by which business, its state with the lender's decline as the
// lender's, the consent it went under (what it shares, until when, whether the lender has been told
// of a revocation), the lender's key fact statement once it approved, and the payment state last
// sent to the lender. Read-only with `finance:reconciliation:read`: the owner accepts or withdraws
// in Seller Hub or Pro, the lender decides and pays, and no money passes through the platform.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  HINT,
  OpsHead,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
} from '../../../../../../components/ds';
import { Badge, ErrorState } from '../../../../../../components/kit';
import {
  aprText,
  CONSENT_STATE,
  declineLine,
  lenderUntold,
  PAGE,
  pageFor,
  REQUEST_ID,
  REQUEST_STATE,
  sharedLine,
  subjectOf,
  type AcrossDetail,
} from '../../../../../../lib/invoice-discounting';
import { rupees } from '../../../../../../lib/money';
import { moment } from '../../../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../../../lib/server';

export const metadata: Metadata = { title: 'Advance request' };

/** The lender's terms, as the lender set them (L4); the platform decided none of it. */
function KeyFacts({ kfs }: { kfs: NonNullable<AcrossDetail['kfs']> }) {
  return (
    <Panel id="kfs" title={`${kfs.lender}’s key fact statement`}>
      <p className={HINT}>
        The lender’s terms, version {kfs.version}. The platform set none of them.
      </p>
      <Facts
        items={[
          { key: 'invoice', label: 'Amount offered on', value: rupees(kfs.invoicePaise) },
          { key: 'advance', label: 'Advance', value: rupees(kfs.advancePaise) },
          { key: 'discount', label: 'Discount charge', value: rupees(kfs.discountChargePaise) },
          {
            key: 'fee',
            label: 'Processing fee',
            value: `${rupees(kfs.processingFeePaise)} plus GST ${rupees(kfs.processingFeeGstPaise)}`,
          },
          { key: 'apr', label: 'Annual percentage rate', value: aprText(kfs.aprBps) },
          { key: 'repay', label: 'Repay on', value: kfs.repayOn },
          {
            key: 'recourse',
            label: 'Recourse',
            value: kfs.withRecourse ? 'With recourse to the business' : 'Without recourse',
          },
          { key: 'cooling', label: 'Cooling-off', value: `${kfs.coolingOffDays} days` },
          { key: 'grievance', label: 'Lender’s grievance officer', value: kfs.grievanceOfficer },
        ]}
      />
    </Panel>
  );
}

/** Dates that happened, each a fact. */
function datedFacts(r: AcrossDetail) {
  const dated: [string, string, string | null][] = [
    ['shown', 'Terms first shown', r.kfsShownAt],
    ['paid', 'Paid by the lender', r.disbursedAt],
    ['closed', 'Settled', r.closedAt],
  ];
  return dated
    .filter((d): d is [string, string, string] => d[2] !== null)
    .map(([key, label, at]) => ({ key, label, value: moment(at) }));
}

function RequestFacts({ r }: { r: AcrossDetail }) {
  const subject = subjectOf(r);
  const decline = declineLine(r);
  const code = <code className={CODE}>{subject.id}</code>;
  return (
    <Panel id="request" title="The request">
      <Facts
        items={[
          {
            key: 'business',
            label: 'Business',
            value: (
              <Link href={pageFor(r.orgId)} className={ROW_LINK}>
                <code className={CODE}>{r.orgId}</code>
              </Link>
            ),
          },
          {
            key: 'subject',
            label: subject.label,
            value: subject.href ? (
              <Link href={subject.href} className={ROW_LINK}>
                {code}
              </Link>
            ) : (
              code
            ),
          },
          { key: 'amount', label: 'Amount', value: rupees(r.amountPaise) },
          { key: 'release', label: 'Expected release', value: moment(r.expectedReleaseAt) },
          { key: 'lender', label: 'Lender', value: r.lender },
          { key: 'asked', label: 'Asked', value: moment(r.createdAt) },
          ...(decline ? [{ key: 'decline', label: 'Decline', value: decline }] : []),
          ...(r.offerExpiresAt && r.status === 'approved'
            ? [{ key: 'offer', label: 'Offer open until', value: moment(r.offerExpiresAt) }]
            : []),
          ...(r.kfsAcceptedAt
            ? [
                {
                  key: 'accepted',
                  label: 'Accepted',
                  value: `${moment(r.kfsAcceptedAt)}, terms version ${r.kfsVersion ?? 'unknown'}`,
                },
              ]
            : []),
          ...datedFacts(r),
          { key: 'shared', label: 'Payment state last sent', value: sharedLine(r, moment) },
        ]}
      />
    </Panel>
  );
}

function ConsentFacts({ consent }: { consent: AcrossDetail['consent'] }) {
  const state = CONSENT_STATE[consent.state];
  return (
    <Panel id="consent" title="Its consent">
      <Facts
        items={[
          { key: 'id', label: 'Consent', value: <code className={CODE}>{consent.id}</code> },
          {
            key: 'state',
            label: 'State',
            value: (
              <>
                <Badge tone={state.tone}>{state.text}</Badge>
                {lenderUntold(consent) ? (
                  <p className={HINT}>The lender is not yet told; retried.</p>
                ) : null}
              </>
            ),
          },
          { key: 'to', label: 'To', value: `${consent.lender}, version ${consent.version}` },
          {
            key: 'shares',
            label: 'Shares',
            value: consent.fields.map((f) => f.replaceAll('_', ' ')).join(', '),
          },
          { key: 'given', label: 'Given', value: moment(consent.givenAt) },
          {
            key: 'ends',
            label: consent.revokedAt ? 'Revoked' : 'Ends',
            value: moment(consent.revokedAt ?? consent.expiresAt),
          },
        ]}
      />
    </Panel>
  );
}

export default async function AdvanceRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff();
  if (!can(staff, 'finance:reconciliation:read')) notFound();
  const { id } = await params;
  if (!REQUEST_ID.test(id)) notFound();
  const read = await coreApi(staff.token)
    .GET('/admin/invoice-discounting/requests/{requestId}', {
      params: { path: { requestId: id } },
    })
    .catch(() => null);
  if (read?.response.status === 404) notFound();
  const r = read?.data ?? null;
  const back = { href: PAGE, label: 'Invoice discounting' };
  if (!r) {
    return (
      <Page>
        <OpsHead back={back} title="Advance request" />
        <ErrorState title="It did not load" body="Refresh the page in a moment." />
      </Page>
    );
  }
  const state = REQUEST_STATE[r.status];
  return (
    <Page>
      <OpsHead
        back={back}
        title={r.label}
        eyebrow={<Badge tone={state.tone}>{state.text}</Badge>}
        lede="Read only. The owner accepts or withdraws in their app; the lender decides and pays the business directly."
      />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <RequestFacts r={r} />
          {r.kfs ? <KeyFacts kfs={r.kfs} /> : null}
        </div>
        <div className={RECORD_COLUMN}>
          <ConsentFacts consent={r.consent} />
        </div>
      </div>
    </Page>
  );
}

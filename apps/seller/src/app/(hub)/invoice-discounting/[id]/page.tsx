// One invoice discounting request (docs/design/lender-financing.md §3, §5, L3, L4; TX-05 screens):
// its state, the lender's decision as the lender's, the lender's key fact statement once it offers
// (reading this page records it shown, L4), accepting it by the version read, the lender's own
// journey for its checks and agreement, what was paid and when it is repaid, withdrawing before the
// lender pays, and the consent with its revocation. Owners only (`org:money:manage`). The advance
// and its repayment are between the business's and the lender's own bank accounts.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Alert,
  Bullets,
  CHECK,
  CHECK_BOX,
  Facts,
  FORM,
  HINT,
  HubHead,
  ListCard,
  Page,
  StateBadge,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../../components/icons';
import { day, moment, rupees } from '../../../../lib/format';
import {
  CONSENT_STATE,
  decisionLine,
  errorOf,
  FIELD_TEXT,
  HOME,
  kfsLines,
  lenderOf,
  noticeOf,
  ownerMoves,
  REQUEST_ID,
  requestHref,
  STATUS,
  type RequestDetail,
} from '../../../../lib/invoice-discounting';
import { coreApi, requireSeller } from '../../../../lib/session';
import { acceptOffer, revokeConsent, withdrawRequest } from '../actions';

export const metadata: Metadata = { title: 'Invoice discounting request' };

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

/** The lender's own pages for its checks, bank account and agreement: https only. */
const safeLink = (url: string | null) => (url && /^https:\/\/[^\s]+$/.test(url) ? url : null);

/** What happened when: asked, accepted, paid, cooling-off, settled. */
function Timeline({ r, lender }: { r: RequestDetail; lender: string }) {
  const items = [
    { key: 'asked', label: 'Asked', value: moment(r.createdAt) },
    r.offerExpiresAt && r.status === 'approved'
      ? { key: 'offer', label: 'Offer open until', value: moment(r.offerExpiresAt) }
      : null,
    r.kfsAcceptedAt
      ? { key: 'accepted', label: 'You accepted', value: moment(r.kfsAcceptedAt) }
      : null,
    r.disbursedAt
      ? { key: 'paid', label: `${lender} paid the advance`, value: moment(r.disbursedAt) }
      : null,
    r.coolingOffEndsAt
      ? {
          key: 'cooling',
          label: 'Cooling-off with the lender ends',
          value: moment(r.coolingOffEndsAt),
        }
      : null,
    r.kfs && (r.status === 'disbursed' || r.status === 'closed')
      ? {
          key: 'repay',
          label: `Repay ${lender} by`,
          value: day(`${r.kfs.repayOn}T00:00:00+05:30`),
        }
      : null,
    r.closedAt
      ? { key: 'closed', label: `${lender} reported it settled`, value: moment(r.closedAt) }
      : null,
  ].filter((i): i is { key: string; label: string; value: string } => i !== null);
  return <Facts items={items} />;
}

function OfferCard({ r, canAccept }: { r: RequestDetail; canAccept: boolean }) {
  const kfs = r.kfs!;
  return (
    <ListCard id="offer" title={`${kfs.lender}’s key fact statement`}>
      <div className={`${FORM} p-5`} data-slot="discount-kfs">
        <p className={HINT}>
          These are the lender’s terms, decided by the lender. Version {kfs.version}.
        </p>
        <Facts items={kfsLines(kfs).map(({ key, label, value }) => ({ key, label, value }))} />
        {canAccept ? (
          <form action={acceptOffer} className={FORM}>
            <input type="hidden" name="requestId" value={r.id} />
            <input type="hidden" name="kfsVersion" value={kfs.version} />
            <label className={CHECK}>
              <input type="checkbox" name="read" value="yes" required className={CHECK_BOX} />
              <span>I have read this key fact statement and accept the lender’s offer.</span>
            </label>
            <button type="submit" className={`${hubCta('brand')} self-start`}>
              Accept the offer
            </button>
          </form>
        ) : null}
      </div>
    </ListCard>
  );
}

function ConsentCard({ r, canRevoke }: { r: RequestDetail; canRevoke: boolean }) {
  const state = CONSENT_STATE[r.consent.state];
  return (
    <ListCard id="consent" title="Your consent">
      <div className={`${FORM} p-5`} data-slot="discount-consent-state">
        <p>
          <StateBadge tone={state.tone}>{state.label}</StateBadge>
        </p>
        <p className="text-sm text-ink">
          Given {moment(r.consent.givenAt)}
          {r.consent.revokedAt
            ? `, revoked ${moment(r.consent.revokedAt)}`
            : `, ends ${moment(r.consent.expiresAt)}`}
          . It shares:
        </p>
        <Bullets items={r.consent.fields.map((f) => FIELD_TEXT[f])} />
        {canRevoke ? (
          <form action={revokeConsent} className={FORM}>
            <input type="hidden" name="consentId" value={r.consent.id} />
            <input type="hidden" name="requestId" value={r.id} />
            <p className={HINT}>
              Revoking stops everything we send the lender about this invoice and withdraws the
              request if the lender has not paid yet. An advance already paid stays between you and
              the lender.
            </p>
            <button type="submit" className={`${hubCta('outline')} self-start`}>
              Revoke the consent
            </button>
          </form>
        ) : null}
      </div>
    </ListCard>
  );
}

export default async function RequestPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!REQUEST_ID.test(id)) notFound();
  const seller = await requireSeller(requestHref(id));
  const api = coreApi(seller.token);
  const at = { params: { path: { orgId: seller.org.id, requestId: id } } };
  const back = { href: HOME, label: 'Invoice discounting' };
  if (!seller.isOwner) {
    return (
      <Page>
        <HubHead back={back} title="Invoice discounting request" />
        <Alert tone="info" icon={<AlertIcon />}>
          Only an owner of your business may open a request and its lender’s terms.
        </Alert>
      </Page>
    );
  }
  const [read, overview] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}', at),
    api
      .GET('/v1/orgs/{orgId}/invoice-discounting', {
        params: { path: { orgId: seller.org.id } },
      })
      .catch(() => null),
  ]);
  if (read.response.status === 404) notFound();
  const r = read.data;
  if (!r) {
    return (
      <Page>
        <HubHead back={back} title="Invoice discounting request" />
        <Alert tone="danger" icon={<AlertIcon />}>
          {read.response.status === 403
            ? 'Only an owner of your business may open a request and its lender’s terms.'
            : 'The request cannot be read just now. Try again in a moment.'}
        </Alert>
      </Page>
    );
  }
  const lender = lenderOf(r, overview?.data?.lender);
  const state = STATUS[r.status];
  const moves = ownerMoves(r, seller.isOwner);
  const decision = decisionLine(r, lender);
  const journey = safeLink(r.continueUrl);
  const told = noticeOf(search.notice);
  const problem = errorOf(search.error);
  return (
    <Page>
      <HubHead
        back={back}
        title={`Invoice ${r.invoiceNumber}`}
        lede={`${rupees(r.invoicePaise)} · payment due to you ${day(r.expectedReleaseAt)} · lender ${lender}`}
      />
      {told ? (
        <Alert tone="success" icon={<CheckIcon />}>
          {told}
        </Alert>
      ) : null}
      {problem ? (
        <Alert tone="danger" icon={<AlertIcon />}>
          {problem}
        </Alert>
      ) : null}
      <ListCard id="state" title="Where it stands">
        <div className={`${FORM} p-5`} data-slot="discount-state" data-status={r.status}>
          <p>
            <StateBadge tone={state.tone} wrap>
              {state.label}
            </StateBadge>
          </p>
          {decision ? (
            <p className="text-sm text-ink" data-slot="lender-decision">
              {decision} This is the lender’s decision; we do not decide or lend.
            </p>
          ) : null}
          {r.status === 'submitted' ? (
            <p className={HINT}>{lender} decides; its answer shows here.</p>
          ) : null}
          {r.status === 'disbursed' ? (
            <p className="text-sm text-ink">
              {lender} paid the advance into your own bank account. Repay it from your own account
              as its key fact statement says; we do not take it from your payout. To exit within the
              cooling-off, contact the lender.
            </p>
          ) : null}
          <Timeline r={r} lender={lender} />
          {journey && ['approved', 'accepted', 'disbursed'].includes(r.status) ? (
            <p>
              <a
                href={journey}
                target="_blank"
                rel="noopener noreferrer"
                className={hubCta('outline', 'sm')}
              >
                {lender}’s own pages: checks, bank account and agreement
              </a>
            </p>
          ) : null}
          {moves.withdraw ? (
            <form action={withdrawRequest}>
              <input type="hidden" name="requestId" value={r.id} />
              <button type="submit" className={hubCta('outline')}>
                Withdraw the request
              </button>
            </form>
          ) : null}
        </div>
      </ListCard>
      {r.kfs ? <OfferCard r={r} canAccept={moves.accept} /> : null}
      <ConsentCard r={r} canRevoke={moves.revoke} />
      <p className={HINT}>
        <Link href={`/seller-orders/${r.orderId}`}>The order this invoice is for</Link>
      </p>
    </Page>
  );
}

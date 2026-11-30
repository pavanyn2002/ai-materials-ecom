// One warranty claim on the seller's goods (warranties.md §3, §4, W6, Q3, Q4). Comms' seller
// link (`service_request`, audience `seller`) opens this exact path. What the customer wrote and
// sent, the order line, the site and the deadlines; while open, accept (a pickup and a
// replacement from the same listing, no refund) or decline with a reason; once accepted, the
// warranty return's state and, when the seller moves the goods itself or stock ran out, the
// order's own return steps for it. Another seller's claim is not found. In the app's look
// (TF-UI-40): a record page, the claim in the main column and the answer or the replacement
// beside it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PhotoStrip } from '../../../../components/desk';
import {
  Disclosure,
  Done,
  FIELD,
  Facts,
  HINT,
  HUB_CONTROL,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  STEP_FORM,
  StateBadge,
  TEXT_LINK,
  cn,
  hubCta,
} from '../../../../components/ds';
import { PhotoPicker } from '../../../../components/photo-picker';
import { runtimeBrand } from '../../../../lib/brand';
import { moment } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import { DELIVERY_TEXT, MAX_PROOF_PHOTOS, type SellerOrder } from '../../../../lib/orders';
import { coreApi, requireSeller, type Seller } from '../../../../lib/session';
import {
  CLAIM_ID,
  CLAIM_STATUS,
  claimDeadlines,
  claimSteps,
  returnSteps,
  siteText,
  warrantyReturnText,
  type WarrantyClaim,
} from '../../../../lib/warranty-claims';
import { acceptClaim, claimReturnReceived, claimReturnReplaced, declineClaim } from '../actions';

export const metadata: Metadata = { title: 'Warranty claim' };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | undefined>>;

/**
 * The claim's order as the shop's order, or null when it is a project order (core-api answers
 * 404: those are replaced through Ops, W6) or the claim names none.
 */
async function shopOrderOf(seller: Seller, orderId: string | null): Promise<SellerOrder | null> {
  if (!orderId) return null;
  const { data, response } = await coreApi(seller.token).GET(
    '/v1/orgs/{orgId}/seller-orders/{id}',
    { params: { path: { orgId: seller.org.id, id: orderId } } },
  );
  if (data) return data;
  if (response.status === 404) return null;
  throw new Error(`seller order failed with HTTP ${response.status}`);
}

/** A support number in running text. */
function Phone({ number }: { number: string }) {
  return (
    <a href={`tel:${number}`} className={TEXT_LINK}>
      {number}
    </a>
  );
}

/**
 * Proof of a replacement handed over: photos and who received it, as an order's delivery.
 */
function ReplacedForm({
  claimId,
  orderId,
  submit,
}: {
  claimId: string;
  orderId: string;
  submit: string;
}) {
  return (
    <form action={claimReturnReplaced} className={STEP_FORM}>
      <input type="hidden" name="claimId" value={claimId} />
      <input type="hidden" name="orderId" value={orderId} />
      <PhotoPicker
        label={`Photos of the replacement at the site (1 to ${MAX_PROOF_PHOTOS})`}
        max={MAX_PROOF_PHOTOS}
      />
      <label className={cn(FIELD, 'w-full')}>
        <span>Who received it</span>
        <input name="receivedBy" maxLength={100} required className={HUB_CONTROL} />
      </label>
      <button type="submit" className={hubCta('brand')}>
        {submit}
      </button>
    </form>
  );
}

/** Accepting: how many to replace, after what it means. */
function AcceptForm({ claim, own }: { claim: WarrantyClaim; own: boolean }) {
  return (
    <form action={acceptClaim} className={STEP_FORM}>
      <input type="hidden" name="claimId" value={claim.id} />
      {claim.orderedQuantity ? (
        <input type="hidden" name="delivered" value={claim.orderedQuantity} />
      ) : null}
      <p className={HINT} id="accept-hint">
        Accepting arranges a pickup of the faulty goods and a replacement from the same listing,
        from your stock. There is no refund: the order and your payout stay as they are.{' '}
        {own
          ? 'You collect the goods and deliver the replacement yourself, as you did the order.'
          : 'Our carrier collects the goods and delivers the replacement.'}
      </p>
      <label className={cn(FIELD, 'w-full')}>
        <span>
          How many to replace
          {claim.orderedQuantity ? ` (1 to ${claim.orderedQuantity}, all by default)` : ''}
        </span>
        <input
          type="number"
          name="quantity"
          inputMode="numeric"
          min={1}
          max={claim.orderedQuantity ?? undefined}
          step={1}
          defaultValue={claim.orderedQuantity ?? undefined}
          aria-describedby="accept-hint"
          className={HUB_CONTROL}
        />
      </label>
      <button type="submit" className={hubCta('brand')}>
        Accept and replace
      </button>
    </form>
  );
}

/** The answer to an open claim: accept with a quantity, or decline with a reason. */
function AnswerPanel({
  claim,
  order,
  steps,
  supportPhone,
}: {
  claim: WarrantyClaim;
  order: SellerOrder | null;
  steps: { accept: boolean; decline: boolean };
  supportPhone: string;
}) {
  const own = order?.deliveryMode === 'seller' || order?.deliveryMode === 'pickup';
  return (
    <Panel id="next" title="Your answer" tone="raised">
      {steps.accept ? (
        <AcceptForm claim={claim} own={own} />
      ) : steps.decline ? (
        <p className={HINT}>
          This came from a project order: its goods are replaced through our team. Call seller
          support on <Phone number={supportPhone} /> to arrange it, or decline with your reason.
        </p>
      ) : null}
      {steps.decline ? (
        <Disclosure summary="Decline the claim">
          <form action={declineClaim} className={STEP_FORM}>
            <input type="hidden" name="claimId" value={claim.id} />
            <label className={cn(FIELD, 'w-full')}>
              <span>Why the warranty does not cover it</span>
              <input name="reason" minLength={3} maxLength={500} required className={HUB_CONTROL} />
            </label>
            <p className={HINT}>The customer is told your reason, and our team may review it.</p>
            <button type="submit" className={hubCta('danger')}>
              Decline the claim
            </button>
          </form>
        </Disclosure>
      ) : null}
    </Panel>
  );
}

/** An accepted claim: the warranty return's state, and the seller's own steps on it. */
function ReturnPanel({
  claim,
  order,
  isOwner,
}: {
  claim: WarrantyClaim;
  order: SellerOrder | null;
  isOwner: boolean;
}) {
  const steps = returnSteps(claim, order?.deliveryMode ?? null, isOwner);
  const state = warrantyReturnText(claim.returnStatus);
  return (
    <Panel id="next" title="The replacement" tone="raised">
      <p className="text-sm text-ink">
        {state ?? 'Being arranged'}
        {order ? ` · ${DELIVERY_TEXT[order.deliveryMode]}` : ''}.
      </p>
      {order && steps.received ? (
        <form action={claimReturnReceived} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="claimId" value={claim.id} />
          <input type="hidden" name="orderId" value={order.id} />
          <button type="submit" className={hubCta('brand')}>
            The goods are back with us
          </button>
          <span className={HINT}>The replacement then comes from your listing’s stock.</span>
        </form>
      ) : null}
      {order && steps.replaced ? (
        <ReplacedForm
          claimId={claim.id}
          orderId={order.id}
          submit="Mark the replacement as delivered"
        />
      ) : null}
      {order && steps.ownUnit ? (
        <>
          <p className={HINT}>
            Your listing has no stock for the replacement. Add stock and it goes out; or deliver one
            of your own units and give its proof here.
          </p>
          <ReplacedForm
            claimId={claim.id}
            orderId={order.id}
            submit="Mark my own unit as delivered"
          />
        </>
      ) : null}
      {order ? (
        <p className={HINT}>
          <Link href={`/seller-orders/${order.id}`} className={TEXT_LINK}>
            Open the order
          </Link>{' '}
          for its delivery and papers.
        </p>
      ) : null}
    </Panel>
  );
}

/** What the customer wrote and sent, the order line, the site and the deadlines. */
function ClaimPanel({
  claim,
  order,
  now,
  supportPhone,
}: {
  claim: WarrantyClaim;
  order: SellerOrder | null;
  now: Date;
  supportPhone: string;
}) {
  const line = order?.lines.find((l) => l.lineNo === claim.lineNo);
  const site = siteText(claim.site);
  const photos = claim.photos.flatMap((p) => (p.url ? [{ id: p.id, url: p.url }] : []));
  const live = claim.status === 'open' || claim.status === 'in_progress';
  const orderPage = claim.orderId
    ? order
      ? `/seller-orders/${claim.orderId}`
      : `/orders/${claim.orderId}`
    : null;
  const facts: ({ key: string; label: string; value: ReactNode } | null)[] = [
    { key: 'wrote', label: 'They wrote', value: `“${claim.description}”` },
    orderPage
      ? {
          key: 'order',
          label: 'Order',
          value: (
            <>
              <Link href={orderPage} className={TEXT_LINK}>
                {order ? `Order of ${moment(order.createdAt)}` : 'Project order'}
              </Link>
              {claim.lineNo !== null ? `, line ${claim.lineNo}` : ''}
            </>
          ),
        }
      : null,
    line || claim.orderedQuantity !== null
      ? {
          key: 'delivered',
          label: 'Delivered',
          value: `${claim.orderedQuantity ?? line?.quantity}${
            line ? ` × ${line.description} (${line.sku})` : ''
          }`,
        }
      : null,
    site
      ? {
          key: 'site',
          label: 'Site',
          value: `${site}${claim.site?.contactName ? ` · ask for ${claim.site.contactName}` : ''}`,
        }
      : null,
    ...claimDeadlines(claim, now).map((d) => ({
      key: d.key,
      label: d.label,
      value: (
        <>
          {moment(d.at)}
          {d.overdue ? (
            <>
              {' '}
              <StateBadge tone="problem">Overdue</StateBadge>
            </>
          ) : null}
        </>
      ),
    })),
  ];
  return (
    <Panel id="claim" title="What the customer says">
      <Facts items={facts.filter((f) => f !== null)} />
      {photos.length > 0 ? (
        <PhotoStrip
          label="Photos the customer sent"
          photos={photos}
          alt={(i) => `The customer’s photo ${i + 1}`}
        />
      ) : null}
      {live ? (
        <Muted>
          Questions about a claim? Call our seller support on <Phone number={supportPhone} />.
        </Muted>
      ) : null}
    </Panel>
  );
}

export default async function WarrantyClaimPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  if (!CLAIM_ID.test(id)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/warranty-claims/${id}`);
  const { data: claim, response } = await coreApi(seller.token).GET(
    '/v1/orgs/{orgId}/warranty-claims/{id}',
    { params: { path: { orgId: seller.org.id, id } } },
  );
  if (response.status === 404) notFound();
  if (!claim) throw new Error(`warranty claim failed with HTTP ${response.status}`);
  const [brand, order] = await Promise.all([runtimeBrand(), shopOrderOf(seller, claim.orderId)]);
  const now = new Date();
  const status = CLAIM_STATUS[claim.status];
  const steps = claimSteps(claim, seller.isOwner, order !== null);
  const answer = claim.status === 'open' && (steps.accept || steps.decline);
  const side = [
    answer ? (
      <AnswerPanel
        key="answer"
        claim={claim}
        order={order}
        steps={steps}
        supportPhone={brand.support.phone}
      />
    ) : null,
    claim.status === 'open' && !seller.isOwner ? (
      <Muted key="owners">Only the business’s owners answer a claim.</Muted>
    ) : null,
    claim.status === 'in_progress' ? (
      <ReturnPanel key="return" claim={claim} order={order} isOwner={seller.isOwner} />
    ) : null,
    claim.status === 'declined' ? (
      <Panel key="declined" id="declined" title="You declined it">
        {claim.declineReason ? <p className="text-sm text-ink">“{claim.declineReason}”</p> : null}
        <Muted>
          {brand.names.ops} may review it: if they find the warranty covers it, the replacement is
          arranged and shows here.
        </Muted>
      </Panel>
    ) : null,
    claim.resolution ? (
      <Muted key="resolution">
        Our team closed it{claim.resolvedAt ? ` on ${moment(claim.resolvedAt)}` : ''}: “
        {claim.resolution}”
      </Muted>
    ) : null,
  ].filter(Boolean);
  const main = (
    <ClaimPanel claim={claim} order={order} now={now} supportPhone={brand.support.phone} />
  );

  return (
    <Page>
      <HubHead
        back={{ href: '/warranty-claims', label: 'Warranty claims' }}
        title={claim.title}
        meta={
          <>
            <StateBadge tone={status.tone}>{status.label}</StateBadge> Filed{' '}
            {moment(claim.createdAt)}
          </>
        }
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      {side.length > 0 ? (
        <div className={RECORD_LAYOUT}>
          <div className={RECORD_COLUMN}>{main}</div>
          <aside className={RECORD_COLUMN} aria-label="What you do next">
            {side}
          </aside>
        </div>
      ) : (
        main
      )}
    </Page>
  );
}

// A trade account (docs/design/trade-accounts.md §1, §4): a designer's, architect's or contractor's
// business, verified through Network, that buys at its tier's prices with GST invoices in its
// name. The customer applies here; once verified they choose the business in the cart. Its points
// and its own referral code (growth.md §4, G3, G4; R2-02) show once it is verified; another
// business's trade link (`?ref=`) fills the code it was referred with. In the site's look
// (TF-UI-40).
import { Badge, cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { applyForTrade, claimTradeReferral, fillTradeFromGst } from './actions';
import { tradeOrgOf } from './org';
import {
  AccountHead,
  AccountPage,
  Actions,
  Disclosure,
  FIELD_ROW,
  FORM,
  GROUP,
  GROUP_LEGEND,
  Muted,
  Notice,
  Panel,
} from '../../../../components/account/ds';
import { FromGst, GstFillNote } from '../../../../components/account/gst-fill-note';
import { Invitations } from '../../../../components/account/invitations';
import { TradePoints } from '../../../../components/account/points-view';
import {
  ReferralClaimForm,
  ReferralList,
  ReferralShare,
  ReferralTerms,
} from '../../../../components/account/referral-view';
import { fromGst, kept, type GstField, type GstFill } from '../../../../lib/account/gst-fill';
import { gstFillOf } from '../../../../lib/account/gst-lookup';
import { errorText, noticeText } from '../../../../lib/account/messages';
import type { PointsView } from '../../../../lib/account/points';
import { referralCode } from '../../../../lib/account/referral-code';
import {
  referralLede,
  referralLink,
  shareMessage,
  type ReferralView,
} from '../../../../lib/account/referrals';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import {
  professions,
  tradeBusinessTypes,
  tradeStanding,
  type TradeParty,
} from '../../../../lib/account/trade';
import { statementMonth, statementPath } from '../../../../lib/account/trade-extras';
import { inviteNotices, inviteOutcomeOf } from '../../../../lib/account/supplier-invite';
import { myInvite } from '../../../../lib/account/supplier-invite-claim';
import { siteUrl } from '../../../../lib/content';
import { myCoupons, storefrontSettings } from '../../../../lib/site-data';
import { whatsappDraftOf, type WhatsappDraft } from '../../../../lib/account/whatsapp';
import { runtimeBrand } from '../../../../lib/brand';
import { tradeAccount } from '../../../../i18n/messages/trade-account';
import { getLocale, getT, requestLocale, serverT } from '../../../../i18n/server';
import {
  CHOICE_INPUT,
  CHOICE_PILL,
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  HINT,
  LEGEND,
} from '../../../../components/ds/styles';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeAccount);
  return { title: t('metaTitle') };
}

/** Examples in the form's fields: codes, not words. */
const PAN_EXAMPLE = 'ABCDE1234F';
const STATE_EXAMPLE = 'KA';

type Search = Promise<Record<string, string | undefined>>;

const TONE = { todo: 'safe', waiting: 'waiting', done: 'safe', blocked: 'problem' } as const;

/** The standing card's edge and mark by its tone; the title says the state in words. */
// i18n-ignore: class names
const STANDING_EDGE = {
  safe: 'border-success-border',
  waiting: 'border-signal',
  problem: 'border-danger-border',
} as const;

/** Points are earned and a code shared once Ops verified the business (a suspended one keeps them). */
const REWARDED = new Set<TradeParty['status']>(['verified', 'suspended']);

/** A supplier's invite fast-tracks the application while it is not yet decided (V5). */
const UNDECIDED = new Set<TradeParty['status']>(['draft', 'in_review']);

interface Rewards {
  points: PointsView | null;
  referral: ReferralView | null;
}

/** The business's points and its referral code; either is null while core-api cannot answer. */
async function rewardsOf(token: string, orgId: string): Promise<Rewards> {
  const api = coreApi(token);
  const at = { params: { path: { orgId } } };
  const [points, referral] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/points', at),
    api.GET('/v1/orgs/{orgId}/referral', at),
  ]);
  return { points: points.data ?? null, referral: referral.data ?? null };
}

async function TradeReferral({ view, days }: { view: ReferralView; days: number }) {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(tradeAccount)]);
  const link = referralLink(siteUrl(), view.code, 'trade');
  const message = shareMessage({ brand: brand.names.product, code: view.code, link, view, locale });
  return (
    <>
      <ReferralShare
        title={t('referTitle')}
        lede={referralLede(view, locale)}
        code={view.code}
        link={link}
        message={message}
        kind="trade"
      />
      <ReferralTerms view={view} days={days} />
      <ReferralList view={view} />
    </>
  );
}

/** Network's view of the business, or null before it applied. */
async function partyOf(token: string, orgId: string | null): Promise<TradeParty | null> {
  if (!orgId) return null;
  const { data, response } = await coreApi(token).GET('/v1/orgs/{orgId}/network', {
    params: { path: { orgId } },
  });
  if (response.status === 404) return null;
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`network failed with HTTP ${response.status}`);
  return data.party;
}

type Initial = (name: string, saved: string) => string;

/** Who the business is: its legal name, what it is and does, and its PAN. */
function BusinessFields({
  party,
  fill,
  wa,
  initial,
}: {
  party: TradeParty | null;
  fill: GstFill | null;
  wa: WhatsappDraft | null;
  initial: Initial;
}) {
  const t = serverT(tradeAccount);
  const locale = requestLocale();
  return (
    <>
      <label className={FIELD}>
        <span>{t('legalName')}</span>
        <input
          className={CONTROL}
          name="legalName"
          autoComplete="organization"
          maxLength={200}
          defaultValue={initial('legalName', wa?.legalName ?? party?.legalName ?? '')}
          required
        />
        <FromGst shown={fromGst(fill, 'legalName')} />
      </label>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('businessType')}</span>
          <select
            className={CONTROL}
            name="businessType"
            defaultValue={initial(
              'businessType',
              wa?.businessType ?? party?.businessType ?? 'proprietorship',
            )}
          >
            {Object.entries(tradeBusinessTypes(locale)).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>{t('profession')}</span>
          <select
            className={CONTROL}
            name="profession"
            defaultValue={initial(
              'profession',
              wa?.profession ?? party?.profession ?? 'interior_designer',
            )}
          >
            {Object.entries(professions(locale)).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={cn(FIELD, 'sm:max-w-xs')}>
        <span>{t('pan')}</span>
        <input
          className={cn(CONTROL, 'font-mono uppercase')}
          name="pan"
          autoCapitalize="characters"
          maxLength={10}
          defaultValue={fill?.pan ?? wa?.pan ?? undefined}
          placeholder={party ? t('panEnding', { last4: party.panLast4 }) : PAN_EXAMPLE}
          required
        />
        {fill?.pan ? (
          <Badge tone="info" className="self-start">
            {t('fromGstin')}
          </Badge>
        ) : null}
      </label>
    </>
  );
}

/** The registered address, which the GST records can fill. */
function AddressFields({
  party,
  fill,
  initial,
}: {
  party: TradeParty | null;
  fill: GstFill | null;
  initial: Initial;
}) {
  const t = serverT(tradeAccount);
  const address = party?.registeredAddress;
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label className={FIELD}>
          <span>{t('address')}</span>
          <input
            className={CONTROL}
            name="addressLine1"
            maxLength={200}
            defaultValue={initial('addressLine1', address?.line1 ?? '')}
          />
          <FromGst shown={fromGst(fill, 'addressLine1')} />
        </label>
        <label className={FIELD}>
          <span>{t('area')}</span>
          <input
            className={CONTROL}
            name="addressLine2"
            maxLength={200}
            defaultValue={initial('addressLine2', address?.line2 ?? '')}
          />
          <FromGst shown={fromGst(fill, 'addressLine2')} />
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className={FIELD}>
          <span>{t('city')}</span>
          <input
            className={CONTROL}
            name="addressCity"
            maxLength={100}
            defaultValue={initial('addressCity', address?.city ?? '')}
          />
          <FromGst shown={fromGst(fill, 'addressCity')} />
        </label>
        <label className={FIELD}>
          <span>{t('stateCode')}</span>
          <input
            className={CONTROL}
            name="addressState"
            maxLength={2}
            placeholder={STATE_EXAMPLE}
            defaultValue={initial('addressState', address?.state ?? '')}
          />
          <FromGst shown={fromGst(fill, 'addressState')} />
        </label>
        <label className={FIELD}>
          <span>{t('pincode')}</span>
          <input
            className={CONTROL}
            name="addressPincode"
            inputMode="numeric"
            maxLength={6}
            defaultValue={initial('addressPincode', address?.pincode ?? '')}
          />
          <FromGst shown={fromGst(fill, 'addressPincode')} />
        </label>
      </div>
    </>
  );
}

/** Registered for GST or not, the GSTIN with "Fill from GST records", and the address. */
function GstFields({
  party,
  fill,
  wa,
  registered,
  initial,
}: {
  party: TradeParty | null;
  fill: GstFill | null;
  wa: WhatsappDraft | null;
  registered: boolean;
  initial: Initial;
}) {
  const t = serverT(tradeAccount);
  return (
    <>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('gstQuestion')}</legend>
        <div className="flex flex-wrap gap-2">
          <label className={CHOICE_PILL}>
            <input
              className={CHOICE_INPUT}
              type="radio"
              name="gstRegistered"
              value="yes"
              defaultChecked={registered}
            />
            {t('gstYes')}
          </label>
          <label className={CHOICE_PILL}>
            <input
              className={CHOICE_INPUT}
              type="radio"
              name="gstRegistered"
              value="no"
              defaultChecked={!registered}
            />
            {t('gstNo')}
          </label>
        </div>
      </fieldset>
      <fieldset className={GROUP}>
        <legend className={GROUP_LEGEND}>{t('gstLegend')}</legend>
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
          <label className={cn(FIELD, 'sm:max-w-xs sm:flex-1')}>
            <span>{t('gstin')}</span>
            <input
              className={cn(CONTROL, 'font-mono uppercase')}
              name="gstin"
              autoCapitalize="characters"
              maxLength={15}
              defaultValue={fill ? fill.gstin : (wa?.gstin ?? party?.gstin ?? '')}
              aria-describedby={fill ? 'gstin-hint gst-fill-note' : 'gstin-hint'}
            />
          </label>
          <button
            type="submit"
            formAction={fillTradeFromGst}
            formNoValidate
            className={cn(cta('outline', 'md'), 'self-start sm:self-auto')}
          >
            {t('fillFromGst')}
          </button>
        </div>
        <p className={HINT} id="gstin-hint">
          {t('fillHint')}
        </p>
        <GstFillNote fill={fill} />
        <AddressFields party={party} fill={fill} initial={initial} />
      </fieldset>
    </>
  );
}

function ApplicationForm({
  party,
  referral,
  fill,
  params,
  wa,
}: {
  party: TradeParty | null;
  referral: string | null;
  /** An application started on WhatsApp (whatsapp-onboarding.md §6.3): fills the form. */
  wa: WhatsappDraft | null;
  /** "Fill from GST records" came back (gst-services.md §3); null otherwise. */
  fill: GstFill | null;
  params: Record<string, string | undefined>;
}) {
  const t = serverT(tradeAccount);
  // The records' values, else what was typed before the fill, else what is saved.
  const initial: Initial = (name, saved) =>
    fill ? (fill.values[name as GstField] ?? kept(params, name) ?? '') : saved;
  const registered = fill
    ? fill.outcome === 'filled' || kept(params, 'gstRegistered') !== 'no'
    : wa
      ? wa.gstClassification === 'registered'
      : party
        ? party.gstClassification === 'registered'
        : true;
  const filledNote =
    wa && wa.documents > 0 ? t('whatsappFilledPhotos', { n: wa.documents }) : t('whatsappFilled');
  return (
    <form
      key={fill ? `gst-${fill.gstin}-${fill.outcome}` : wa ? `wa-${wa.id}` : 'saved'}
      action={applyForTrade}
      className={FORM}
    >
      {referral ? <input type="hidden" name="ref" value={referral} /> : null}
      {wa ? (
        <>
          <input type="hidden" name="draft" value={wa.id} />
          <Notice tone="success" role="note" data-testid="whatsapp-filled">
            {filledNote}
          </Notice>
        </>
      ) : null}
      <BusinessFields party={party} fill={fill} wa={wa} initial={initial} />
      <GstFields party={party} fill={fill} wa={wa} registered={registered} initial={initial} />
      <p className={HINT}>{t('reviewHint')}</p>
      <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
        {party ? t('sendAgain') : t('apply')}
      </button>
    </form>
  );
}

/** Where the business stands, and its ways on once verified. */
function Standing({
  party,
  standing,
  orgId,
}: {
  party: TradeParty;
  standing: ReturnType<typeof tradeStanding>;
  orgId: string | undefined;
}) {
  const t = serverT(tradeAccount);
  const tone = TONE[standing.tone];
  const statement = statementPath(statementMonth(undefined), orgId);
  return (
    <section
      data-ds
      data-slot="trade-standing"
      data-tone={tone}
      aria-labelledby="trade-standing"
      className={cn(
        'flex min-w-0 flex-col items-start gap-3 rounded-container border border-l-4 bg-surface p-5 shadow-raised sm:p-6',
        STANDING_EDGE[tone],
      )}
    >
      <p className="inline-flex min-w-0 items-center gap-2 text-sm font-medium [overflow-wrap:anywhere] text-ink-muted">
        <span aria-hidden="true">●</span>
        {party.legalName}
        {party.gstin ? ` · ${t('gstinOf', { gstin: party.gstin })}` : ''}
      </p>
      <h2 id="trade-standing" className="font-heading text-xl font-semibold text-ink">
        {standing.title}
      </h2>
      <p className="text-sm leading-relaxed text-ink">{standing.detail}</p>
      {party.status === 'verified' ? (
        <Actions>
          <Link href="/cart" className={cta('signal', 'md')}>
            {t('goToCart')}
          </Link>
          <Link href={statement} className={cta('outline', 'md')}>
            {t('monthlyStatement')}
          </Link>
          <Link href="/account/reorders" className={cta('outline', 'md')}>
            {t('scheduledReorders')}
          </Link>
          {/* trade-credit.md §5: a credit line through the lending partner. */}
          <Link href="/account/trade/credit" className={cta('outline', 'md')}>
            {t('tradeCredit')}
          </Link>
        </Actions>
      ) : null}
    </section>
  );
}

export default async function TradePage({ searchParams }: { searchParams: Search }) {
  const [params, locale, t] = await Promise.all([searchParams, getLocale(), getT(tradeAccount)]);
  const { notice, error, ref, invited } = params;
  // A trade link's code survives signing in: it travels in the page's own address.
  const referral = referralCode(ref);
  const customer = await requireCustomer(
    referral ? `/account/trade?ref=${referral}` : '/account/trade',
  );
  const org = await tradeOrgOf(customer.token);
  const party = org?.usable ? await partyOf(customer.token, org.orgId) : null;
  const standing = party ? tradeStanding(party, locale) : null;
  const closed = org !== null && !org.usable;
  const editable = !closed && (!party || party.status === 'draft');
  const rewarded = org?.usable && party && REWARDED.has(party.status) ? org.orgId : null;
  const fill = editable ? await gstFillOf(customer.token, params) : null;
  const wa = editable ? await whatsappDraftOf(customer.token, params.draft) : null;
  const [rewards, coupons] = rewarded
    ? await Promise.all([rewardsOf(customer.token, rewarded), myCoupons(customer.token)])
    : [null, null];
  // G1 and G4's numbers in force (configuration.md C7).
  const settings = await storefrontSettings();
  // Who invited them (supplier-invites.md V3): sign-in or the join page claimed the link's code and
  // left its outcome in `invited`; the attribution itself is core-api's.
  const invites = inviteNotices(
    inviteOutcomeOf(invited),
    await myInvite(customer.token),
    !closed && (!party || UNDECIDED.has(party.status)),
    locale,
  );
  const told = noticeText(notice, locale);
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {invites.map((text) => (
        <Notice key={text} tone="info">
          {text}
        </Notice>
      ))}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {closed ? <Notice tone="danger">{errorText('trade_closed', locale)}</Notice> : null}
      {/* A firm's member joins it here or from the projects page (R2-30). */}
      <Invitations token={customer.token} back="/account/trade" />
      {party && standing ? <Standing party={party} standing={standing} orgId={org?.orgId} /> : null}
      {editable ? (
        <Panel id="application" title={party ? t('yourApplication') : t('applyHeading')}>
          {referral && !party ? <Muted>{t('applyingWithCode', { code: referral })}</Muted> : null}
          <ApplicationForm
            party={party}
            referral={party ? null : referral}
            fill={fill}
            params={params}
            wa={wa}
          />
        </Panel>
      ) : null}
      {rewards ? (
        rewards.points ? (
          <TradePoints
            points={rewards.points}
            coupons={coupons ?? []}
            multiple={settings.pointsGoodsMultiple}
            couponDays={settings.couponDays}
          />
        ) : (
          <Notice tone="danger">{t('pointsUnavailable')}</Notice>
        )
      ) : null}
      {rewards?.referral ? (
        <TradeReferral view={rewards.referral} days={settings.referralDays} />
      ) : null}
      {org?.usable && party ? (
        <Disclosure id="trade-referred" open={referral !== null} summary={t('referredQuestion')}>
          <ReferralClaimForm
            action={claimTradeReferral}
            kind="trade"
            defaultCode={referral}
            days={settings.referralDays}
          />
        </Disclosure>
      ) : null}
    </AccountPage>
  );
}

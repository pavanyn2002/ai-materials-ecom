// Refer a friend (docs/design/growth.md §1, §4; R2-02): the customer's own code with its link to
// copy or send on WhatsApp, what a referral earns in plain words, the friends it referred as states
// only (never who), and a form to use a friend's code within a week of joining. The code is made
// on the first visit. Rewards are coupons Comms tells both people about; this page explains them
// and lists the person's coupons still to use, each one tap from the cart. In the site's look
// (TF-UI-40): the customer area's head and panels.
import type { Metadata } from 'next';
import { claimMyReferral } from './actions';
import { AccountHead, AccountPage, Notice, Panel } from '../../../../components/account/ds';
import { MyCoupons } from '../../../../components/account/my-coupons';
import {
  ReferralClaimForm,
  ReferralList,
  ReferralShare,
  ReferralTerms,
} from '../../../../components/account/referral-view';
import { keptReferral } from '../../../../lib/account/referral-claim';
import { referralLede, referralLink, shareMessage } from '../../../../lib/account/referrals';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { siteUrl } from '../../../../lib/content';
import { myCoupons, storefrontSettings } from '../../../../lib/site-data';
import { runtimeBrand } from '../../../../lib/brand';
import { tradeReferrals } from '../../../../i18n/messages/trade-referrals';
import { getLocale, getT } from '../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeReferrals);
  return { title: t('metaTitle') };
}

export default async function ReferPage() {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(tradeReferrals)]);
  const customer = await requireCustomer('/account/refer');
  const [{ data: view }, kept, coupons, settings] = await Promise.all([
    coreApi(customer.token).GET('/v1/me/referral'),
    keptReferral(),
    myCoupons(customer.token),
    storefrontSettings(),
  ]);
  const link = view ? referralLink(siteUrl(), view.code, view.kind) : null;
  return (
    <AccountPage>
      <AccountHead
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={view ? referralLede(view, locale) : undefined}
      />
      {!view || !link ? (
        <Notice tone="danger">{t('unavailable')}</Notice>
      ) : (
        <>
          <ReferralShare
            title={t('yourCode')}
            code={view.code}
            link={link}
            message={shareMessage({
              brand: brand.names.product,
              code: view.code,
              link,
              view,
              locale,
            })}
            kind={view.kind}
          />
          <MyCoupons coupons={coupons} empty={t('noCoupons')} />
          <ReferralTerms view={view} days={settings.referralDays} />
          <ReferralList view={view} />
        </>
      )}
      <Panel id="referred" title={t('referredQuestion')}>
        <ReferralClaimForm
          action={claimMyReferral}
          kind="customer"
          defaultCode={kept}
          days={settings.referralDays}
        />
      </Panel>
    </AccountPage>
  );
}

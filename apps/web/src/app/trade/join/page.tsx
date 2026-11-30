// Where a supplier's invite link lands (docs/design/supplier-invites.md §1, V1, V3; R2-53): what a
// trade account is, and Continue, which keeps the code through sign-in (the person's own OTP) and
// ends on the Trade page. The seller is not named: who invited is known only once signed in. In
// the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { joinWithInvite } from './actions';
import { PageFrame } from '../../../components/page-frame';
import { cta } from '../../../components/public/sections';
import { Checklist, OfferCard } from '../../../components/public/page-parts';
import { TRADE_PAGE } from '../../../lib/account/referral-code';
import { inviteCode, JOIN_PATH } from '../../../lib/account/supplier-invite';
import { runtimeBrand } from '../../../lib/brand';
import { siteUrl } from '../../../lib/content';
import { param, type Search } from '../../../lib/site';
import { tradePublic } from '../../../i18n/messages/trade-public';
import { getT } from '../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradePublic);
  return {
    title: t('inviteMetaTitle'),
    // Each link carries a seller's code: never indexed.
    robots: { index: false },
  };
}

export default async function JoinTradePage({ searchParams }: { searchParams: Promise<Search> }) {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(tradePublic)]);
  const code = inviteCode(param(await searchParams, 'invite'));
  const crumbs = [{ name: t('inviteCrumb'), path: JOIN_PATH }];
  if (!code) {
    return (
      <PageFrame
        siteUrl={siteUrl()}
        crumbs={crumbs}
        eyebrow={t('inviteEyebrow')}
        title={t('inviteIncompleteTitle')}
        lede={t('inviteIncompleteLede')}
      >
        <OfferCard>
          <Link href={TRADE_PAGE} className={cta('signal', 'lg')}>
            {t('apply')}
          </Link>
        </OfferCard>
      </PageFrame>
    );
  }
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={crumbs}
      eyebrow={t('inviteEyebrow')}
      title={t('inviteTitle', { brand: brand.names.product })}
      lede={t('lede')}
    >
      <OfferCard>
        <Checklist items={[t('benefitPrices'), t('benefitInvoices'), t('inviteFrontOfQueue')]} />
        <p className="text-base leading-relaxed text-ink-muted">{t('inviteSignIn')}</p>
        <form action={joinWithInvite}>
          <input type="hidden" name="invite" value={code} />
          <button type="submit" className={cta('signal', 'lg')}>
            {t('continue')}
          </button>
        </form>
      </OfferCard>
    </PageFrame>
  );
}

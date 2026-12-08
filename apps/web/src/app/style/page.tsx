// The style quiz and its result (docs/design/style-quiz.md §1, §4), at /style: a visitor with a
// profile (the account's, or this browser's quiz before sign-in) sees it, with a way to retake;
// anyone else, or a retake, gets the deck. Without enough photos the quiz is not offered
// (QUIZ_UNAVAILABLE). In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AccountHead, AccountPage, Notice } from '../../components/account/ds';
import { cta, TEXT_LINK } from '../../components/ds/styles';
import { StyleQuiz } from '../../components/storefront/style-quiz';
import { StyleResult } from '../../components/storefront/style-result';
import { SHOP_CRUMB, ShopFrame } from '../../components/storefront/shop-frame';
import { discoverStyle } from '../../i18n/messages/discover-style';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { signInPath } from '../../lib/account/paths';
import { siteUrl } from '../../lib/content';
import { partOn } from '../../lib/edition';
import { param, type Search } from '../../lib/site';
import { guestStyle, myStyle, previewStyle, sessionCookie, styleDeck } from '../../lib/site-data';
import { STYLE_PATH, styleNotice } from '../../lib/storefront/style';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(discoverStyle);
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    alternates: await pageAlternates(STYLE_PATH),
  };
}

/**
 * The profile to show, or null to show the quiz: the account's from a quiz, else this browser's
 * quiz (`device` when signed in: taken before sign-in and not in the account yet).
 */
async function profileOf(token: string | undefined) {
  if (token) {
    const mine = await myStyle(token);
    if (mine?.quizTakenAt) return { ...mine, from: 'account' as const };
  }
  const guest = await guestStyle();
  const scored = guest ? await previewStyle(guest.answers) : null;
  return scored ? { ...scored, learning: false, from: token ? 'device' : 'guest' } : null;
}

export default async function StylePage({ searchParams }: { searchParams: Promise<Search> }) {
  const [query, token, locale, t] = await Promise.all([
    searchParams,
    sessionCookie(),
    getLocale(),
    getT(discoverStyle),
  ]);
  const retake = param(query, 'retake') === '1';
  const notice = styleNotice(param(query, 'notice'), locale);
  const profile = retake ? null : await profileOf(token);
  const deck = profile ? null : await styleDeck();
  const shop = await partOn('catalogue.products');
  /** A link in running words, to the page given. */
  const link = (href: string) => (chunks: ReactNode) => (
    <Link href={href} className={TEXT_LINK}>
      {chunks}
    </Link>
  );
  return (
    <ShopFrame
      siteUrl={siteUrl()}
      crumbs={[SHOP_CRUMB, { name: t('yourStyle'), path: STYLE_PATH }]}
    >
      <AccountPage>
        <AccountHead
          eyebrow={t('eyebrow')}
          title={profile ? t('yourStyle') : t('metaTitle')}
          lede={profile ? undefined : t('lede')}
        />
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {profile ? (
          <>
            <StyleResult styles={profile.styles} rooms={profile.rooms} />
            <div className="flex flex-wrap gap-3">
              <Link href={localeHref(locale, '/')} className={cta('brand', 'md')}>
                {t('seeCollections')}
              </Link>
              <Link
                href={localeHref(locale, `${STYLE_PATH}?retake=1`)}
                className={cta('outline', 'md')}
              >
                {t('takeAgain')}
              </Link>
            </div>
            <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
              {profile.from === 'account' && profile.learning
                ? t.rich('accountLearning', { link: link('/account/style') })
                : profile.from === 'account'
                  ? t.rich('accountAnswers', {
                      privacy: link('/account/privacy'),
                      manage: link('/account/style'),
                    })
                  : profile.from === 'device'
                    ? t.rich('device', { link: link('/account/style') })
                    : t.rich('guest', { link: link(signInPath('/account/style')) })}
            </p>
          </>
        ) : deck ? (
          <>
            {/* A new deck (the photos changed) starts the answers afresh. */}
            <StyleQuiz key={deck.map((image) => image.id).join()} images={deck} />
            <noscript>
              <p className="max-w-prose rounded-container border border-warning-border bg-warning-bg p-4 text-sm text-warning-fg">
                {t('noScript')}
              </p>
            </noscript>
          </>
        ) : (
          <p className="max-w-prose rounded-container border border-dashed border-border bg-surface p-6 text-sm leading-relaxed text-ink-muted">
            {/* The shop where the install has one; its services where it has not. */}
            {shop
              ? t.rich('closed', { link: link(localeHref(locale, '/products')) })
              : t.rich('closedServices', { link: link(localeHref(locale, '/services')) })}
          </p>
        )}
      </AccountPage>
    </ShopFrame>
  );
}

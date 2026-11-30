// The customer's style profile (docs/design/style-quiz.md §1, §4, ST3, ST7): what it says, what
// shapes it, and retaking or deleting it; a quiz taken before signing in that did not move yet is
// offered again (§7). When Growth cannot answer, the page says so and deleting stays possible.
// In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AccountHead, AccountPage, Muted, Notice, Panel } from '../../../../components/account/ds';
import { cta, TEXT_LINK } from '../../../../components/ds/styles';
import { StyleResult } from '../../../../components/storefront/style-result';
import { discoverStyle } from '../../../../i18n/messages/discover-style';
import { getLocale, getT } from '../../../../i18n/server';
import { day } from '../../../../lib/account/format';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { requireCustomer } from '../../../../lib/account/session';
import { guestStyle, myStyle } from '../../../../lib/site-data';
import { STYLE_PATH } from '../../../../lib/storefront/style';
import { deleteStyle, keepGuestStyle } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(discoverStyle);
  return { title: t('yourStyle') };
}

type Search = Promise<{ notice?: string; error?: string }>;

export default async function AccountStylePage({ searchParams }: { searchParams: Search }) {
  const [locale, t] = await Promise.all([getLocale(), getT(discoverStyle)]);
  const customer = await requireCustomer('/account/style');
  const [{ notice, error }, profile, guest] = await Promise.all([
    searchParams,
    myStyle(customer.token),
    guestStyle(),
  ]);
  const taken = profile?.quizTakenAt != null;
  const noticeWords = noticeText(notice, locale);
  /** A link to the privacy page in running words. */
  const privacy = (chunks: ReactNode) => (
    <Link href="/account/privacy" className={TEXT_LINK}>
      {chunks}
    </Link>
  );
  return (
    <AccountPage narrow>
      <AccountHead title={t('yourStyle')} lede={t('accountIntro')} />
      {noticeWords ? <Notice tone="success">{noticeWords}</Notice> : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {guest ? (
        <Panel id="style-guest" tone="raised" title={t('guestTitle')}>
          <Muted>{t('guestTaken', { date: day(guest.takenAt) })}</Muted>
          <form action={keepGuestStyle}>
            <button type="submit" className={cta('brand', 'md')}>
              {t('keepAnswers')}
            </button>
          </form>
        </Panel>
      ) : null}
      {profile ? (
        <Panel
          id="style-profile"
          title={taken ? t('fromQuiz', { date: day(profile.quizTakenAt!) }) : t('noQuiz')}
        >
          {taken || profile.styles.length > 0 ? (
            <StyleResult styles={profile.styles} rooms={profile.rooms} headingLevel="h3" />
          ) : (
            <Muted>{t('quizPrompt')}</Muted>
          )}
          <Muted>
            {profile.learning ? t('learningYear') : t.rich('onlyQuiz', { link: privacy })}
          </Muted>
          <Link href={`${STYLE_PATH}?retake=1`} className={`${cta('outline', 'md')} self-start`}>
            {taken ? t('retake') : t('take')}
          </Link>
        </Panel>
      ) : (
        <Panel id="style-profile" title={t('unavailableTitle')}>
          <Muted>{t('unavailableText')}</Muted>
        </Panel>
      )}
      {/* Unread, it may exist: deleting stays possible. */}
      {!profile || taken || profile.learning ? (
        <Panel id="style-delete" title={t('deleteTitle')}>
          <Muted>{t('deleteText')}</Muted>
          <form action={deleteStyle}>
            <button type="submit" className={cta('danger', 'md')}>
              {t('deleteButton')}
            </button>
          </form>
        </Panel>
      ) : null}
    </AccountPage>
  );
}

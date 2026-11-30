// Signed-in devices (ASVS 3.3.4, pro-team.md T6): every session of the account, this one marked,
// with signing out one or all the others. Above them the account's phone and email, changed after
// a code on the current one (identity.md §4.6, R0-05). In the brand's look (TF-UI-12).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import { AccountHead, AccountPage, Muted, Notice } from '../../../../components/account/ds';
import { cta } from '../../../../components/ds/styles';
import { accountContacts } from '../../../../i18n/messages/account-contacts';
import { accountSecurity } from '../../../../i18n/messages/account-security';
import { getLocale, getT } from '../../../../i18n/server';
import { contactStage } from '../../../../lib/account/contacts';
import { day } from '../../../../lib/account/format';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { identity, requireCustomer } from '../../../../lib/account/session';
import { signOutDevice, signOutOthers } from './actions';
import { Contacts } from './contacts';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountSecurity);
  return { title: t('metaTitle') };
}

type Search = Promise<{
  notice?: string;
  error?: string;
  stage?: string;
  challenge?: string;
  sentTo?: string;
}>;

export default async function SecurityPage({ searchParams }: { searchParams: Search }) {
  const customer = await requireCustomer('/account/security');
  const people = identity(customer.token);
  const [params, list, me, locale, t, tContacts] = await Promise.all([
    searchParams,
    people.GET('/v1/me/sessions'),
    people.GET('/v1/me'),
    getLocale(),
    getT(accountSecurity),
    getT(accountContacts),
  ]);
  const { notice, error } = params;
  if (!list.data) throw new Error(`sessions failed with HTTP ${list.response.status}`);
  const { sessions } = list.data;
  const others = sessions.filter((s) => !s.current).length;
  return (
    <AccountPage narrow>
      <AccountHead title={t('title')} lede={t('lede')} />
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {me.data ? (
        <Contacts contacts={me.data.identities} step={contactStage(params)} t={tContacts} />
      ) : null}
      <ul className="flex flex-col gap-3">
        {sessions.map((s) => (
          <li key={s.id}>
            <section
              aria-label={s.deviceLabel ?? t('device')}
              className={cn(
                'flex flex-col gap-3 rounded-container border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between',
                s.current ? 'border-brand' : 'border-border',
              )}
            >
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="font-heading text-base font-semibold break-words text-ink">
                  {t('deviceName', {
                    name: s.deviceLabel ?? t('unknownDevice'),
                    current: s.current ? 'yes' : 'no',
                  })}
                </h2>
                <Muted>{t('used', { issued: day(s.issuedAt), seen: day(s.lastSeenAt) })}</Muted>
              </div>
              {s.current ? null : (
                <form action={signOutDevice} className="shrink-0">
                  <input type="hidden" name="sessionId" value={s.id} />
                  <button type="submit" className={cta('outline', 'sm')}>
                    {t('signOutDevice')}
                  </button>
                </form>
              )}
            </section>
          </li>
        ))}
      </ul>
      {others > 0 ? (
        <form action={signOutOthers}>
          <button type="submit" className={cta('danger', 'md')}>
            {t('signOutOthers', { n: others })}
          </button>
        </form>
      ) : null}
    </AccountPage>
  );
}

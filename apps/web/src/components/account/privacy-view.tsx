// The customer's privacy page (docs/design/compliance.md §6): the notice they agreed to, and
// marketing, analytics and personalisation on or off with one tap. Download, erasure and the
// Grievance Officer follow in data-rights-view.tsx (data-rights.md §6). In the site's look
// (TF-UI-12): each choice a panel, ruled in the brand's colour while it is on.
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  setAnalytics,
  setMarketing,
  setPersonalisation,
} from '../../app/account/(signed-in)/privacy/actions';
import { accountPrivacy } from '../../i18n/messages/account-privacy';
import { serverT } from '../../i18n/server';
import { day } from '../../lib/account/format';
import type { PrivacyFacts } from '../../lib/account/privacy';
import { cta, TEXT_LINK } from '../ds/styles';
import { Panel } from './ds';

/** One consent: where it stands in words, and the one button that turns it the other way. */
function Choice({
  id,
  title,
  granted,
  state,
  action,
  button,
}: {
  id: string;
  title: string;
  granted: boolean;
  state: ReactNode;
  action: (form: FormData) => Promise<void>;
  button: string;
}) {
  return (
    <Panel id={id} title={title} tone={granted ? 'raised' : 'surface'}>
      <p className="text-sm leading-relaxed text-ink">{state}</p>
      <form action={action}>
        <input type="hidden" name="granted" value={granted ? 'no' : 'yes'} />
        <button type="submit" className={cta(granted ? 'outline' : 'brand', 'sm')}>
          {button}
        </button>
      </form>
    </Panel>
  );
}

export function PrivacyView({ facts }: { facts: PrivacyFacts }) {
  const t = serverT(accountPrivacy);
  const { marketing, analytics, personalisation } = facts;
  return (
    <>
      <Panel id="notice" title={t('noticeTitle')}>
        <p className="text-sm leading-relaxed text-ink">
          {t.rich('notice', {
            agreed: facts.notice ? 'yes' : 'no',
            version: facts.notice?.version ?? '',
            date: facts.notice ? day(facts.notice.givenAt) : '',
            changed: facts.noticeChanged ? 'yes' : 'no',
            link: (chunks) => (
              <Link href="/policies/privacy" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </Panel>
      <Choice
        id="marketing"
        title={t('marketingTitle')}
        granted={marketing.granted}
        state={
          marketing.granted
            ? marketing.at
              ? t('marketingOnSince', { date: day(marketing.at) })
              : t('marketingOn')
            : t('marketingOff')
        }
        action={setMarketing}
        button={marketing.granted ? t('marketingStop') : t('marketingStart')}
      />
      <Choice
        id="analytics"
        title={t('analyticsTitle')}
        granted={analytics.granted}
        state={
          analytics.granted
            ? analytics.at
              ? t('analyticsOnSince', { date: day(analytics.at) })
              : t('analyticsOn')
            : t('analyticsOff')
        }
        action={setAnalytics}
        button={analytics.granted ? t('analyticsStop') : t('analyticsStart')}
      />
      <Choice
        id="personalisation"
        title={t('styleTitle')}
        granted={personalisation.granted}
        state={
          <>
            {personalisation.granted
              ? personalisation.at
                ? t('styleOnSince', { date: day(personalisation.at) })
                : t('styleOn')
              : t('styleOff')}{' '}
            <Link href="/account/style" className={TEXT_LINK}>
              {t('seeStyle')}
            </Link>
          </>
        }
        action={setPersonalisation}
        button={personalisation.granted ? t('styleStop') : t('styleStart')}
      />
    </>
  );
}

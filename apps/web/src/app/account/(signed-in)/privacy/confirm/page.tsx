// Confirming a download or an erasure with the code Identity sent (docs/design/data-rights.md I1):
// the request opens only once the code is right; an erasure also asks the customer to confirm
// that it cannot be undone once it has run. A ready download taken more than ten minutes after
// the last code asks for a new one too (I3). In the site's look (TF-UI-12).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AccountHead,
  AccountPage,
  Actions,
  Notice,
  Surface,
} from '../../../../../components/account/ds';
import {
  CHECK,
  CHECK_BOX,
  CONTROL,
  cta,
  FIELD,
  TEXT_LINK,
} from '../../../../../components/ds/styles';
import { accountPrivacy } from '../../../../../i18n/messages/account-privacy';
import { getLocale, getT } from '../../../../../i18n/server';
import { isConfirmKind } from '../../../../../lib/account/data-rights';
import { errorText } from '../../../../../lib/account/messages';
import { requireCustomer } from '../../../../../lib/account/session';
import { confirmDataRequest, downloadExport, startDataRequest } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountPrivacy);
  return { title: t('confirmTitle') };
}

type Search = Promise<{
  kind?: string;
  challenge?: string;
  to?: string;
  request?: string;
  error?: string;
}>;

const WHAT = {
  export: { lede: 'ledeExport', button: 'buttonExport' },
  download: { lede: 'ledeDownload', button: 'buttonDownload' },
  erasure: { lede: 'ledeErasure', button: 'buttonErasure' },
} as const;

export default async function ConfirmPage({ searchParams }: { searchParams: Search }) {
  await requireCustomer('/account/privacy');
  const [{ kind, challenge, to, request, error }, locale, t] = await Promise.all([
    searchParams,
    getLocale(),
    getT(accountPrivacy),
  ]);
  if (!isConfirmKind(kind) || !challenge || (kind === 'download' && !request)) {
    return (
      <AccountPage narrow>
        <AccountHead
          title={t('confirmTitle')}
          lede={t.rich('confirmIncomplete', {
            link: (chunks) => (
              <Link href="/account/privacy" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        />
      </AccountPage>
    );
  }
  const what = WHAT[kind];
  const download = kind === 'download';
  return (
    <AccountPage narrow>
      <AccountHead title={t('confirmTitle')} lede={t(what.lede)} />
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      <Surface>
        <form action={confirmDataRequest} className="flex flex-col items-start gap-4">
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="challenge" value={challenge} />
          <input type="hidden" name="to" value={to ?? ''} />
          {download ? <input type="hidden" name="request" value={request} /> : null}
          <label className={cn(FIELD, 'w-full max-w-xs')}>
            <span>{to ? t('codeSentTo', { to }) : t('code')}</span>
            <input
              className={cn(CONTROL, 'font-mono tracking-[0.3em]')}
              name="code"
              aria-label={t('code')}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          {kind === 'erasure' ? (
            <label className={CHECK}>
              <input className={CHECK_BOX} type="checkbox" name="understood" value="yes" required />
              <span>{t('understood')}</span>
            </label>
          ) : null}
          <button type="submit" className={cta(kind === 'erasure' ? 'danger' : 'brand', 'md')}>
            {t(what.button)}
          </button>
        </form>
      </Surface>
      <Actions>
        <form action={download ? downloadExport : startDataRequest}>
          {download ? (
            <input type="hidden" name="id" value={request} />
          ) : (
            <input type="hidden" name="kind" value={kind} />
          )}
          <button type="submit" className={cta('outline', 'sm')}>
            {t('newCode')}
          </button>
        </form>
        <Link href="/account/privacy" className={cta('ghost', 'sm')}>
          {t('notNow')}
        </Link>
      </Actions>
    </AccountPage>
  );
}

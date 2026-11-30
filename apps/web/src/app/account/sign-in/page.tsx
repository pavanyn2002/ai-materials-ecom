// Sign in with a one-time code: the contact first, then the code. Plain forms and server actions,
// so it works before any script loads. In the site's look (TF-UI-40): a gate, one centred panel.
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { CHOICE_INPUT, CHOICE_PILL, FORM, Muted, Notice } from '../../../components/account/ds';
import {
  CHECK,
  CHECK_BOX,
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  LEGEND,
  TEXT_LINK,
} from '../../../components/ds/styles';
import { Gate, GATE_MARK, GATE_TITLE } from '../../../components/gate';
import { TileMark } from '../../../components/site-chrome';
import { accountSignIn } from '../../../i18n/messages/account-sign-in';
import { getLocale, getT } from '../../../i18n/server';
import { errorText } from '../../../lib/account/messages';
import { safeNext } from '../../../lib/account/paths';
import { runtimeBrand } from '../../../lib/brand';
import { requestCode, verifyCode } from './actions';
import { shownContact, SIGN_IN_CONTACT_COOKIE } from './contact';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountSignIn);
  return { title: t('metaTitle'), robots: { index: false } };
}

type Search = Promise<Record<string, string | undefined>>;

export default async function SignInPage({ searchParams }: { searchParams: Search }) {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(accountSignIn)]);
  const params = await searchParams;
  const next = safeNext(params.next);
  const challenge = params.challenge;
  const to = shownContact((await cookies()).get(SIGN_IN_CONTACT_COOKIE)?.value);
  return (
    <Gate labelledBy="sign-in-title">
      <Link href="/" className={GATE_MARK}>
        <TileMark />
        {brand.names.product}
      </Link>
      <h1 id="sign-in-title" className={GATE_TITLE}>
        {challenge ? t('enterCode') : t('followProject')}
      </h1>
      {params.error ? <Notice tone="danger">{errorText(params.error, locale)}</Notice> : null}
      {challenge ? (
        <form action={verifyCode} className={FORM}>
          <Muted>{to ? t('codeSentTo', { to }) : t('codeSentYou')}</Muted>
          <input type="hidden" name="challengeId" value={challenge} />
          <input type="hidden" name="next" value={next} />
          <label className={FIELD}>
            <span>{t('code')}</span>
            <input
              className={cn(CONTROL, 'font-mono tracking-[0.3em]')}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
            />
          </label>
          {/* DPDP Rules 2025 r.10 (dpdp-loose-ends.md A1): Identity creates an account only with
              this declaration and keeps it with the account consent. */}
          <label className={CHECK}>
            <input className={CHECK_BOX} type="checkbox" name="adult" value="yes" />
            <span>{t('adult')}</span>
          </label>
          <Muted>{t('adultHint', { product: brand.names.product })}</Muted>
          <button type="submit" className={cn(cta('signal', 'lg'), 'w-full')}>
            {t('signIn')}
          </button>
          <Link
            href={`/account/sign-in?next=${encodeURIComponent(next)}`}
            className={cn(TEXT_LINK, 'self-start text-sm')}
          >
            {t('useAnother')}
          </Link>
        </form>
      ) : (
        <form action={requestCode} className={FORM}>
          <Muted>{t('lede')}</Muted>
          <input type="hidden" name="next" value={next} />
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>{t('sendBy')}</legend>
            <div className="flex flex-wrap gap-2">
              <label className={CHOICE_PILL}>
                <input
                  className={CHOICE_INPUT}
                  type="radio"
                  name="kind"
                  value="email"
                  defaultChecked
                />{' '}
                {t('email')}
              </label>
              <label className={CHOICE_PILL}>
                <input className={CHOICE_INPUT} type="radio" name="kind" value="phone" /> {t('sms')}
              </label>
            </div>
          </fieldset>
          <label className={FIELD}>
            <span>{t('contact')}</span>
            <input className={CONTROL} name="value" autoComplete="email" required autoFocus />
          </label>
          <button type="submit" className={cn(cta('signal', 'lg'), 'w-full')}>
            {t('sendCode')}
          </button>
          {/* K2: Identity records the notice's version with the account consent at sign-up. */}
          <Muted>
            {t.rich('agree', {
              terms: (chunks) => (
                <Link href="/policies/terms" className={TEXT_LINK}>
                  {chunks}
                </Link>
              ),
              privacy: (chunks) => (
                <Link href="/policies/privacy" className={TEXT_LINK}>
                  {chunks}
                </Link>
              ),
            })}
          </Muted>
        </form>
      )}
    </Gate>
  );
}

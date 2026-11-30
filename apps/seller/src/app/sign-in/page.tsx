// Sign in with a one-time code: the contact first, then the code. Plain forms and server actions,
// so it works before any script loads. In the app's look (TF-UI-40): one white panel on the cream
// page, the mark over the question, the way to send the code as two pills.
import { policyPath } from '@platform/contracts/policies';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import {
  CHECK,
  CHECK_BOX,
  CHOICE_INPUT,
  CHOICE_PILL,
  FIELD,
  FIELDSET,
  FORM,
  GATE,
  GATE_PANEL,
  GATE_TITLE,
  GateMark,
  HINT,
  HUB_CONTROL,
  LEGEND,
  NotDone,
  TEXT_LINK,
  cn,
  hubCta,
} from '../../components/ds';
import { env } from '../../lib/config';
import { errorText } from '../../lib/messages';
import { safeNext } from '../../lib/paths';
import { requestCode, verifyCode } from './actions';
import { shownContact, SIGN_IN_CONTACT_COOKIE } from './contact';
import { runtimeBrand } from '../../lib/brand';

export const metadata: Metadata = { title: 'Sign in' };

type Search = Promise<Record<string, string | undefined>>;

/** The gate's one action: 48 px, the panel's width. */
// i18n-ignore: class names
const GATE_CTA = cn(hubCta('brand', 'lg'), 'w-full');

function CodeForm({
  challenge,
  next,
  to,
  product,
}: {
  challenge: string;
  next: string;
  to: string | undefined;
  product: string;
}) {
  return (
    <form action={verifyCode} className={FORM}>
      <p className="text-sm text-ink-muted">We sent a 6-digit code to {to ?? 'you'}.</p>
      <input type="hidden" name="challengeId" value={challenge} />
      <input type="hidden" name="next" value={next} />
      <label className={FIELD}>
        <span>Code</span>
        <input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          className={cn(HUB_CONTROL, 'text-lg tracking-[0.3em] sm:text-lg')}
        />
      </label>
      {/* DPDP Rules 2025 r.10 (dpdp-loose-ends.md A1): Identity creates an account only with
          this declaration and keeps it with the account consent. */}
      <label className={CHECK}>
        <input className={CHECK_BOX} type="checkbox" name="adult" value="yes" />
        <span>I am 18 or over</span>
      </label>
      <p className={HINT}>{product} is for adults. You confirm this when you create an account.</p>
      <button type="submit" className={GATE_CTA}>
        Sign in
      </button>
      <Link
        href={`/sign-in?next=${encodeURIComponent(next)}`}
        className={cn(TEXT_LINK, 'self-start text-sm')}
      >
        Use another email or number
      </Link>
    </form>
  );
}

function ContactForm({ next, product }: { next: string; product: string }) {
  return (
    <form action={requestCode} className={FORM}>
      <p className="text-sm text-ink-muted">
        Sign in with a code; no password to remember. New to {product}? The same code sets you up.
      </p>
      <input type="hidden" name="next" value={next} />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Send the code by</legend>
        <div className="flex flex-wrap gap-2">
          <label className={CHOICE_PILL}>
            <input type="radio" name="kind" value="email" defaultChecked className={CHOICE_INPUT} />
            <span>Email</span>
          </label>
          <label className={CHOICE_PILL}>
            <input type="radio" name="kind" value="phone" className={CHOICE_INPUT} />
            <span>SMS</span>
          </label>
        </div>
      </fieldset>
      <label className={FIELD}>
        <span>Email address or mobile number</span>
        <input name="value" autoComplete="email" required autoFocus className={HUB_CONTROL} />
      </label>
      <button type="submit" className={GATE_CTA}>
        Send code
      </button>
      <p className={cn(HINT, 'text-xs')}>
        By continuing you agree to the{' '}
        <a href={new URL(policyPath('terms'), env().WEB_URL).toString()} className={TEXT_LINK}>
          terms of use
        </a>{' '}
        and confirm you have read the{' '}
        <a href={new URL(policyPath('privacy'), env().WEB_URL).toString()} className={TEXT_LINK}>
          privacy notice
        </a>
        .
      </p>
    </form>
  );
}

export default async function SignInPage({ searchParams }: { searchParams: Search }) {
  const brand = await runtimeBrand();
  const params = await searchParams;
  const next = safeNext(params.next);
  const challenge = params.challenge;
  const to = shownContact((await cookies()).get(SIGN_IN_CONTACT_COOKIE)?.value);
  return (
    <main id="main" data-ds className={GATE}>
      <section className={GATE_PANEL} aria-labelledby="sign-in-title">
        <GateMark name={brand.names.seller} />
        <h1 id="sign-in-title" className={GATE_TITLE}>
          {challenge ? 'Enter your code' : 'Your catalogue, stock and orders'}
        </h1>
        <NotDone text={errorText(params.error)} />
        {challenge ? (
          <CodeForm challenge={challenge} next={next} to={to} product={brand.names.seller} />
        ) : (
          <ContactForm next={next} product={brand.names.seller} />
        )}
      </section>
    </main>
  );
}

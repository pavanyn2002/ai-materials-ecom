// An event's RSVP (docs/design/trade-events.md §3), in the site's look (TF-UI-40): the lead form's
// white card with the fields an RSVP needs, posting without scripts, beside the invitation's words.
// Closed once the event has ended (E1); after sending it says only that the RSVP arrived (L6).
import type { BrandConfig } from '@brand/config';
import Link from 'next/link';
import { sendRsvp } from '../app/actions/rsvp';
import { rsvpStatusText } from '../lib/trade-events';
import { tradePublic } from '../i18n/messages/trade-public';
import { requestLocale, serverHref, serverT } from '../i18n/server';
import { CONTROL, cta, FIELD } from './ds/styles';
import { COLUMN, Eyebrow } from './public/sections';
import { Reveal } from './reveal';

/** The phone field's example: digits, not words. */
const PHONE_EXAMPLE = '98xxx xxxxx';

/** A link in the invitation's words. */
// i18n-ignore: class names
const LINK = 'text-brand-ink font-semibold underline-offset-4 hover:underline';

export interface RsvpFormProps {
  brand: BrandConfig;
  slug: string;
  title: string;
  /** `?rsvp=` from the page's URL. */
  status?: string;
  closed: boolean;
}

/** The answer in place of the form: closed, or the RSVP received. */
function Answer({ closed, said }: { closed: boolean; said: string | undefined }) {
  const t = serverT(tradePublic);
  return closed ? (
    <div className="flex flex-col items-start gap-4" role="status">
      <p className="text-base font-medium text-ink">{t('closed')}</p>
      <Link href={serverHref('/trade')} className={cta('outline', 'sm')}>
        {t('upcoming')}
      </Link>
    </div>
  ) : (
    <div
      className="flex flex-col items-start gap-4 rounded-2xl border border-success-border bg-success-bg p-6"
      role="status"
    >
      <p
        className="rounded-full border border-success-border px-3 py-1 text-xs font-bold tracking-widest text-success-fg uppercase"
        aria-hidden="true"
      >
        {t('received')}
      </p>
      <p className="text-base font-medium text-ink">{said}</p>
    </div>
  );
}

function Fields({ brand, slug, said }: { brand: BrandConfig; slug: string; said?: string }) {
  const t = serverT(tradePublic);
  return (
    <form action={sendRsvp} className="flex flex-col gap-4" aria-describedby="rsvp-consent-note">
      {said ? (
        <p
          className="rounded-xl border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-fg"
          role="alert"
        >
          {said}
        </p>
      ) : null}
      <input type="hidden" name="event" value={slug} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={FIELD}>
          <span>{t('yourName')}</span>
          <input
            className={CONTROL}
            name="name"
            autoComplete="name"
            required
            minLength={2}
            maxLength={120}
          />
        </label>
        <label className={FIELD}>
          <span>{t('mobile')}</span>
          <input
            className={CONTROL}
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            pattern={'[+0-9\\s\\-]{10,16}'}
            placeholder={PHONE_EXAMPLE}
          />
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={FIELD}>
          <span>{t('email')}</span>
          <input
            className={CONTROL}
            name="email"
            type="email"
            autoComplete="email"
            maxLength={200}
          />
        </label>
        <label className={FIELD}>
          <span>{t('business')}</span>
          <input className={CONTROL} name="business" autoComplete="organization" maxLength={120} />
        </label>
      </div>
      {/* A field people never see: bots fill it in (crm.md L6). */}
      <div className="absolute -left-[9999px] size-px overflow-hidden" aria-hidden="true">
        <label>
          {t('website')}
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <label className="flex items-start gap-3 text-sm leading-relaxed text-ink-muted">
        <input
          className="mt-1 size-4 shrink-0 accent-brand"
          type="checkbox"
          name="consent"
          value="yes"
          required
        />
        <span id="rsvp-consent-note">
          {t.rich('consent', {
            brand: brand.names.product,
            link: (chunks) => (
              <Link
                href={serverHref('/policies/privacy')}
                className="text-brand-ink underline underline-offset-4"
              >
                {chunks}
              </Link>
            ),
          })}
        </span>
      </label>
      <button type="submit" className={cta('signal', 'lg')}>
        {t('rsvp')}
      </button>
    </form>
  );
}

export function RsvpForm({ brand, slug, title, status, closed }: RsvpFormProps) {
  const t = serverT(tradePublic);
  const said = rsvpStatusText(status, requestLocale());
  const sent = status === 'sent';
  return (
    <section
      data-ds
      id="rsvp"
      aria-labelledby="rsvp-title"
      tabIndex={-1}
      className="relative scroll-mt-24 py-12 outline-none sm:py-16"
    >
      {said ? <Reveal id="rsvp" /> : null}
      <div
        className={`${COLUMN} grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-start lg:gap-12`}
      >
        <div className="flex min-w-0 flex-col items-start gap-4">
          <Eyebrow>{t('rsvp')}</Eyebrow>
          <h2
            id="rsvp-title"
            className="font-heading text-2xl font-bold tracking-tight text-balance text-ink sm:text-4xl"
          >
            {closed ? t('endedTitle') : t('joinUs', { title })}
          </h2>
          <p className="text-base leading-relaxed text-ink-muted sm:text-lg">
            {closed ? t('endedLede') : t('openLede')}
          </p>
          <p className="text-sm text-ink-muted">
            {t.rich('orCall', {
              phone: brand.support.phone,
              link: (chunks) => (
                <a href={`tel:${brand.support.phone}`} className={LINK}>
                  {chunks}
                </a>
              ),
            })}
          </p>
        </div>
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-5 shadow-xl sm:p-8">
          {closed || sent ? (
            <Answer closed={closed} said={said} />
          ) : (
            <Fields brand={brand} slug={slug} said={said} />
          )}
        </div>
      </div>
    </section>
  );
}

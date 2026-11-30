// "Ask us to call" (public-site.md §3, W1): the one form on every public page, as the site's lead
// card (TF-UI-10): a white card with the name and number first, the work and PIN code next, consent
// in words. As a band it sits beside the next steps; as a card it stands in a landing page's hero.
// It posts without scripts, and the answer comes back at the form as fixed words, in the page's
// language.
import type { BrandConfig } from '@brand/config';
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { sendLead } from '../app/actions/lead';
import type { TranslatorOf } from '../i18n/catalogue';
import { publicLead } from '../i18n/messages/public-lead';
import { requestLocale, serverHref, serverT } from '../i18n/server';
import {
  leadCallBack,
  leadPromiseOf,
  leadStatusText,
  SHIPPED_LEAD_PROMISE,
  type LeadPromise,
} from '../lib/leads';
import { storefrontSettings } from '../lib/site-data';
import { CONTROL, FIELD } from './ds/styles';
import { Reveal } from './reveal';

export interface ServiceOption {
  code: string;
  name: string;
}

export interface LeadFormProps {
  /** The brand in force (R2-75). */
  brand: BrandConfig;
  /** The page to come back to, which is also where the lead came from. */
  returnTo: string;
  /** `?lead=` from the page's URL. */
  status?: string;
  services: readonly ServiceOption[];
  serviceCode?: string;
  city?: string;
  title?: string;
  lede?: string;
  /**
   * `band` (the default): a full-width section, the next steps beside the card. `card`: the card
   * alone, for a landing page's hero.
   */
  layout?: 'band' | 'card';
}

type LeadT = TranslatorOf<typeof publicLead>;

const nextSteps = (promise: LeadPromise, t: LeadT) => [
  t('stepCall', { when: leadCallBack(promise, requestLocale()) }),
  t('stepVisit'),
  t('stepQuotes'),
];

/** The form with the call-back promise in force: CRM's public settings (crm.md L3, R2-74). */
export async function LeadForm(props: LeadFormProps) {
  return <LeadFormView {...props} promise={leadPromiseOf(await storefrontSettings())} />;
}

function Sent({ said, returnTo, t }: { said: string | undefined; returnTo: string; t: LeadT }) {
  return (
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
      <a
        href={serverHref(`${returnTo}#lead`)}
        className="text-sm font-semibold text-brand-ink underline-offset-4 hover:underline"
      >
        {t('sendAnother')}
      </a>
    </div>
  );
}

function Fields({
  said,
  returnTo,
  services,
  serviceCode,
  city,
  brand,
  isCard,
  t,
}: Pick<LeadFormProps, 'returnTo' | 'services' | 'serviceCode' | 'city' | 'brand'> & {
  said: string | undefined;
  isCard: boolean;
  t: LeadT;
}) {
  return (
    <form action={sendLead} className="flex flex-col gap-4" aria-describedby="lead-consent-note">
      {said ? (
        <p
          className="rounded-xl border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-fg"
          role="alert"
        >
          {said}
        </p>
      ) : null}
      <input type="hidden" name="returnTo" value={returnTo} />
      {city ? <input type="hidden" name="city" value={city} /> : null}
      <div className={cn('grid grid-cols-1 gap-4', !isCard && 'sm:grid-cols-2')}>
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
            // i18n-ignore: a mobile number's shape, the same in every language
            placeholder="98xxx xxxxx"
          />
        </label>
      </div>
      <div
        className={cn('grid grid-cols-1 gap-4', !isCard && services.length > 0 && 'sm:grid-cols-2')}
      >
        {services.length > 0 ? (
          <label className={FIELD}>
            <span>{t('theWork')}</span>
            <select className={CONTROL} name="serviceCode" defaultValue={serviceCode ?? ''}>
              <option value="">{t('notSure')}</option>
              {services.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className={FIELD}>
          <span>{t('pincode')}</span>
          <input
            className={CONTROL}
            name="pincode"
            inputMode="numeric"
            autoComplete="postal-code"
            pattern="[1-9][0-9]{5}"
            maxLength={6}
          />
        </label>
      </div>
      {isCard ? null : (
        <label className={FIELD}>
          <span>{t('anything')}</span>
          <textarea className={CONTROL} name="message" rows={2} maxLength={2000} />
        </label>
      )}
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
          required
          name="consent"
          value="yes"
        />
        <span id="lead-consent-note">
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
      <button
        type="submit"
        className="min-h-11 cursor-pointer rounded-xl bg-signal px-6 py-2.5 text-base font-semibold text-on-signal shadow-sm outline-none hover:bg-signal-hover focus-visible:ring-3 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
      >
        {t('askToCall')}
      </button>
    </form>
  );
}

export function LeadFormView({
  returnTo,
  status,
  services,
  serviceCode,
  city,
  title,
  lede,
  brand,
  promise = SHIPPED_LEAD_PROMISE,
  layout = 'band',
}: LeadFormProps & { promise?: LeadPromise }) {
  const t = serverT(publicLead);
  const said = leadStatusText(status, requestLocale(), promise);
  const isCard = layout === 'card';
  const ticket =
    status === 'sent' ? (
      <Sent said={said} returnTo={returnTo} t={t} />
    ) : (
      <Fields
        said={said}
        returnTo={returnTo}
        services={services}
        serviceCode={serviceCode}
        city={city}
        brand={brand}
        isCard={isCard}
        t={t}
      />
    );
  const heading = (
    <h2
      id="lead-title"
      className={cn(
        'font-heading font-bold tracking-tight text-balance text-ink',
        isCard ? 'text-xl' : 'text-2xl sm:text-4xl',
      )}
    >
      {title ?? t('title')}
    </h2>
  );
  const phone = (
    <p className="text-sm text-ink-muted">
      {t.rich('orCall', {
        phone: brand.support.phone,
        link: (chunks) => (
          <a
            href={`tel:${brand.support.phone}`}
            className="font-semibold text-brand-ink underline-offset-4 hover:underline"
          >
            {chunks}
          </a>
        ),
      })}
    </p>
  );
  if (isCard) {
    return (
      <section
        data-ds
        id="lead"
        aria-labelledby="lead-title"
        tabIndex={-1}
        className="relative flex scroll-mt-24 flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-xl outline-none sm:p-6"
      >
        {said ? <Reveal id="lead" /> : null}
        <div className="flex flex-col gap-1">
          {heading}
          <p className="text-sm text-ink-muted">{lede ?? t('lede')}</p>
        </div>
        {ticket}
        {phone}
      </section>
    );
  }
  return (
    <section
      data-ds
      id="lead"
      aria-labelledby="lead-title"
      tabIndex={-1}
      className="scroll-mt-24 py-12 outline-none sm:py-16"
    >
      {said ? <Reveal id="lead" /> : null}
      <div className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-start lg:gap-12">
        <div className="flex flex-col gap-4">
          <p className="inline-flex w-fit rounded-full bg-signal-soft px-3 py-1 text-xs font-semibold tracking-wide text-signal-ink uppercase">
            {t('askToCall')}
          </p>
          {heading}
          <p className="text-base leading-relaxed text-ink-muted sm:text-lg">{lede ?? t('lede')}</p>
          <ol className="flex flex-col gap-3">
            {nextSteps(promise, t).map((step, index) => (
              <li key={step} className="flex items-start gap-3 text-sm text-ink">
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-on-brand"
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          {phone}
        </div>
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xl sm:p-8">
          {ticket}
        </div>
      </div>
    </section>
  );
}

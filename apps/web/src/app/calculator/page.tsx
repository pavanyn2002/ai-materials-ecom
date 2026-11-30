// `/calculator` (TF-UI-10): a public EMI calculator whose figures come from the lending partners,
// not the browser. The amount goes to core-api's EMI options (financing.md §5), which reads the
// plans from the payment aggregator's banks, and the page only words them. A plain GET form, so it
// works without scripts and a result can be shared.
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageFrame } from '../../components/page-frame';
import { Section, SectionHead, cta } from '../../components/public/sections';
import { publicCalculator } from '../../i18n/messages/public-calculator';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import { runtimeBrand } from '../../lib/brand';
import {
  CALCULATOR_MAX_RUPEES,
  CALCULATOR_MIN_RUPEES,
  calculatorAmount,
} from '../../lib/calculator';
import { siteUrl } from '../../lib/content';
import { param, type Search } from '../../lib/site';
import { planText } from '../../lib/storefront/emi';
import { calculatorPlans } from '../../lib/site-data';

const PATH = '/calculator';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(publicCalculator);
  return {
    title: t('title'),
    description: t('metaDescription'),
    alternates: await pageAlternates(PATH),
  };
}

const inPaise = (whole: number) => BigInt(whole) * 100n;

export default async function CalculatorPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [search, brand, locale, t] = await Promise.all([
    searchParams,
    runtimeBrand(),
    getLocale(),
    getT(publicCalculator),
  ]);
  const amount = calculatorAmount(param(search, 'amount'));
  const answer = amount.kind === 'ok' ? await calculatorPlans(amount.paise) : null;
  const options = answer === 'failed' ? null : answer;
  const range = {
    min: rupees(inPaise(CALCULATOR_MIN_RUPEES)),
    max: rupees(inPaise(CALCULATOR_MAX_RUPEES)),
  };
  const issuers = new Map<string, NonNullable<typeof options>['plans']>();
  for (const plan of options?.plans ?? []) {
    issuers.set(plan.issuerName, [...(issuers.get(plan.issuerName) ?? []), plan]);
  }
  const shown = amount.kind === 'ok' ? rupees(amount.paise) : '';
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: t('title'), path: PATH }]}
      eyebrow={t('eyebrow')}
      title={t('title')}
      lede={t('lede')}
      after={
        <Section tone="surface" aria-labelledby="calculator-projects">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <SectionHead
              id="calculator-projects"
              title={t('projectsTitle')}
              lede={t('projectsText')}
            />
            <Link className={cta('signal')} href={localeHref(locale, '/support')}>
              {t('talkToUs')}
            </Link>
          </div>
        </Section>
      }
    >
      <div
        data-ds
        className="grid grid-cols-1 gap-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start"
      >
        <form
          action={localeHref(locale, PATH)}
          method="get"
          aria-labelledby="calculator-form"
          className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6"
        >
          <h2 id="calculator-form" className="font-heading text-lg font-semibold text-ink">
            {t('formTitle')}
          </h2>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
            <span>{t('amountLabel')}</span>
            <input
              name="amount"
              inputMode="numeric"
              required
              maxLength={12}
              defaultValue={amount.kind === 'ok' ? String(amount.rupees) : param(search, 'amount')}
              aria-describedby="calculator-help"
              aria-invalid={amount.kind === 'invalid' ? true : undefined}
              className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-ink tabular-nums outline-none focus-visible:border-focus focus-visible:ring-3 focus-visible:ring-focus-ring aria-invalid:border-danger-border"
            />
            <span id="calculator-help" className="text-xs font-normal text-ink-muted">
              {t('amountHelp', range)}
            </span>
          </label>
          {amount.kind === 'invalid' ? (
            <p
              className="rounded-xl border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg"
              role="alert"
            >
              {t('invalid', range)}
            </p>
          ) : null}
          <button type="submit" className={cta('brand')}>
            {t('show')}
          </button>
        </form>
        {answer === 'failed' ? (
          <p
            className="rounded-2xl border border-warning-border bg-warning-bg p-6 text-sm text-warning-fg"
            role="alert"
          >
            {t('failed')}
          </p>
        ) : null}
        {options ? (
          <section aria-labelledby="calculator-plans" className="flex flex-col gap-4">
            <h2 id="calculator-plans" className="font-heading text-2xl font-bold text-ink">
              {t('plansFor', { amount: shown })}
            </h2>
            {issuers.size === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-6 text-sm text-ink-muted">
                {t('none', { amount: shown })}
              </p>
            ) : (
              <div className="relative overflow-x-auto rounded-2xl border border-border bg-surface shadow-sm">
                <table className="w-full text-left text-sm">
                  <thead className="bg-surface-sunken text-xs tracking-wide text-ink-muted uppercase">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        {t('colBank')}
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        {t('colPlan')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[...issuers].flatMap(([issuer, plans]) =>
                      plans.map((plan, index) => (
                        <tr key={`${issuer}-${plan.tenureMonths}`}>
                          <th scope="row" className="px-4 py-3 align-top font-semibold text-ink">
                            {index === 0 ? issuer : <span className="sr-only">{issuer}</span>}
                          </th>
                          <td className="px-4 py-3 text-ink">
                            {plan.noCost ? (
                              <span className="mr-2 rounded-full bg-success-bg px-2 py-0.5 text-xs font-semibold text-success-fg">
                                {t('noCost')}
                              </span>
                            ) : null}
                            {planText(plan, brand.names.product, locale)}
                          </td>
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {options.payLater.length > 0 ? (
              <p className="text-sm text-ink">
                {t('payLater', { names: options.payLater.map((p) => p.name).join(', ') })}
              </p>
            ) : null}
            <p className="text-xs leading-relaxed text-ink-muted">
              {t('note', { brand: brand.names.product })}
            </p>
          </section>
        ) : null}
      </div>
    </PageFrame>
  );
}

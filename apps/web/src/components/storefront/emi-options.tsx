// EMI, pay-later and bank offers (docs/design/financing.md §1, §5): on the product page a line
// with the lowest instalment and the no-cost lengths, opening to every plan; in the cart the plans
// at the price the checkout would charge. The loans are the banks' and the payment partner's; the
// customer chooses EMI or pay-later on the payment page, and no-cost EMI at checkout. In the site's
// look (TF-UI-40): each a `data-ds` root; `data-slot="emi-teaser"` (the product page's disclosure)
// and `"emi-plans"` (the cart's section) are their stable hooks.
import { shopProduct } from '../../i18n/messages/shop-product';
import { requestLocale, serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import { emiLine, planText, type EmiOptions } from '../../lib/storefront/emi';
import { NOTE } from './shop-ds';

/** An issuer's name over its plans, and the bank offers' heading. */
// i18n-ignore: class names
const ISSUER = 'text-xs font-semibold tracking-wide text-ink-muted uppercase';

/** A plan or an offer per line; a no-cost plan in the success colour, its words saying so. */
// i18n-ignore: class names
const PLAN_LIST =
  'flex flex-col gap-1 text-sm text-ink [&>li[data-no-cost]]:font-semibold [&>li[data-no-cost]]:text-success-fg';

function Plans({ options, brandName }: { options: EmiOptions; brandName: string }) {
  const t = serverT(shopProduct);
  const locale = requestLocale();
  const byIssuer = new Map<string, EmiOptions['plans']>();
  for (const plan of options.plans) {
    byIssuer.set(plan.issuerName, [...(byIssuer.get(plan.issuerName) ?? []), plan]);
  }
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {[...byIssuer].map(([issuer, plans]) => (
        <section
          key={issuer}
          className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-3"
          aria-label={t('issuerEmi', { issuer })}
        >
          <h3 className={ISSUER}>{issuer}</h3>
          <ul className={PLAN_LIST}>
            {plans.map((p) => (
              <li key={p.tenureMonths} data-no-cost={p.noCost ? 'true' : undefined}>
                {planText(p, brandName, locale)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Extras({ options }: { options: EmiOptions }) {
  if (options.payLater.length === 0 && options.offers.length === 0) return null;
  const t = serverT(shopProduct);
  return (
    <div className="flex flex-col gap-2">
      {options.offers.length > 0 ? (
        <>
          <h3 className={ISSUER}>{t('bankOffers')}</h3>
          <ul className={PLAN_LIST}>
            {options.offers.map((o) => (
              <li key={o.ref}>{o.title}</li>
            ))}
          </ul>
        </>
      ) : null}
      {options.payLater.length > 0 ? (
        <p className={NOTE}>
          {t('payLaterWith', { names: options.payLater.map((p) => p.name).join(', ') })}
        </p>
      ) : null}
    </div>
  );
}

/** The product page's line, opening to every plan; nothing when no plan takes the price. */
export function EmiTeaser({ options, brandName }: { options: EmiOptions; brandName: string }) {
  const line = emiLine(options, requestLocale());
  if (!line) return null;
  const t = serverT(shopProduct);
  return (
    <details
      data-ds
      data-slot="emi-teaser"
      className="group min-w-0 rounded-2xl border border-border bg-surface shadow-xs"
    >
      {/* The summary's text is the line alone (its chevron is drawn, not written). */}
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-[inherit] px-4 py-2 text-sm font-semibold text-ink outline-none after:inline-block after:shrink-0 after:text-ink-muted after:transition-transform after:content-['▾'_/_''] group-open:after:rotate-180 hover:bg-surface-sunken focus-visible:ring-3 focus-visible:ring-focus-ring motion-reduce:after:transition-none [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{line}</span>
      </summary>
      <div className="flex flex-col gap-4 border-t border-border bg-surface-sunken p-4">
        <p className={NOTE}>{t('teaserNote', { amount: rupees(options.payPaise ?? '0') })}</p>
        <Plans options={options} brandName={brandName} />
        <Extras options={options} />
      </div>
    </details>
  );
}

/** The cart's plans at the price its checkout would charge. */
export function EmiPlans({ options, brandName }: { options: EmiOptions; brandName: string }) {
  if (options.plans.length === 0 && options.payLater.length === 0) return null;
  const t = serverT(shopProduct);
  const line = emiLine(options, requestLocale());
  return (
    <section
      data-ds
      data-slot="emi-plans"
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-xs"
      aria-labelledby="emi-title"
    >
      <h2 id="emi-title" className="font-heading text-base font-semibold text-ink">
        {line ?? t('payLater')}
      </h2>
      {options.payPaise ? (
        <p className={NOTE}>{t('plansNote', { amount: rupees(options.payPaise) })}</p>
      ) : null}
      <Plans options={options} brandName={brandName} />
      <Extras options={options} />
    </section>
  );
}

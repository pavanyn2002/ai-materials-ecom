// The National Consumer Helpline (docs/design/consumer-protection-2026.md CP8): where a customer may
// also take a complaint, on the help page, a grievance's page and the complaint's copy. The numbers
// and addresses are settings (`support.consumer_helpline.*`), shipped as the Government's own; the
// block is left out while `shown` is off. `className` replaces its top margin where a column's gap
// already spaces it (the support request's side column, TF-UI-12).
import { cn } from '@brand/site-ui';
import { publicSupport } from '../i18n/messages/public-support';
import { getT } from '../i18n/server';
import type { ConsumerHelpline } from '../lib/public-settings';

export async function ConsumerHelplineBlock({
  helpline,
  id = 'helpline',
  className = 'mt-10',
}: {
  helpline: ConsumerHelpline;
  /** Its margin: `mt-10` under running content, `mt-0` in a column with its own gap. */
  className?: string;
  /** The section's anchor; the help page links `#helpline`. */
  id?: string;
}) {
  if (!helpline.shown) return null;
  const t = await getT(publicSupport);
  const titleId = `${id}-title`;
  const link = 'text-brand-ink font-semibold underline-offset-4 hover:underline';
  return (
    <section
      data-ds
      id={id}
      aria-labelledby={titleId}
      className={cn(
        'flex scroll-mt-24 flex-col gap-3 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6',
        className,
      )}
    >
      <h2 id={titleId} className="font-heading text-xl font-bold tracking-tight text-ink">
        {t('helplineTitle')}
      </h2>
      <p className="text-sm leading-relaxed text-ink-muted">{t('helplineText')}</p>
      <ul className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
        <li>
          <a className={link} href={`tel:${helpline.phone.replace(/[ -]/g, '')}`}>
            {t('helplinePhone', { phone: helpline.phone })}
          </a>
        </li>
        <li>
          <a className={link} href={helpline.url} rel="noopener noreferrer" target="_blank">
            {t('helplineOnline')}
          </a>
        </li>
        <li>
          <a
            className={link}
            href={helpline.commissionUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t('helplineCommission')}
          </a>
        </li>
      </ul>
    </section>
  );
}

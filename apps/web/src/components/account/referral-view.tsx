// Referrals in the customer area (docs/design/growth.md §1, §3, §4; R2-02): a code to share with
// its link (copy, or send on WhatsApp), the terms in plain words, the referrals as states only
// (never who), and the form that uses someone else's code. Shared by Refer a friend and the
// Trade page; the pages own the data and the form's action. In the site's look (TF-UI-40): white
// panels, the code large in the brand's ink, each referral's state a badge that repeats its word.
import { Badge, cn, type BadgeProps } from '@brand/site-ui';
import type { ReactNode } from 'react';
import { PUBLIC_SETTING_DEFAULTS } from '../../lib/public-settings';
import type { Tone } from '../../lib/account/format';
import {
  newestFirst,
  referralStatus,
  referralStatusDetail,
  referralTermsLines,
  referralWho,
  whatsAppLink,
  type ReferralKind,
  type ReferralView,
} from '../../lib/account/referrals';
import { tradeReferrals } from '../../i18n/messages/trade-referrals';
import { requestLocale, serverT } from '../../i18n/server';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { CopyButton } from './copy-button';
import { Actions, Muted } from './ds';

/** A referral's state in the badge's colours; its word says it (ui-direction.md §4). */
const BADGE_TONE: Record<Tone, NonNullable<BadgeProps['tone']>> = {
  waiting: 'warning',
  safe: 'brand',
  done: 'success',
  problem: 'danger',
  neutral: 'neutral',
};

/**
 * A titled white panel whose ids the pages and their links already use (`#trade-referral`), so
 * the section's id and its heading's are given apart, unlike the blocks' `Panel`.
 */
function ReferralPanel({
  id,
  headingId,
  title,
  raised = false,
  children,
}: {
  id?: string;
  headingId: string;
  title: ReactNode;
  /** The code to share: the page's one next step. */
  raised?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      data-ds
      id={id}
      aria-labelledby={headingId}
      className={cn(
        'flex min-w-0 flex-col items-start gap-4 rounded-container border border-border bg-surface p-5 sm:p-6',
        raised && 'border-l-4 border-brand shadow-raised',
      )}
    >
      <h2
        id={headingId}
        className="font-heading text-lg leading-snug font-semibold text-ink sm:text-xl"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The code large, the link to copy, and WhatsApp with the message ready. */
export function ReferralShare({
  title,
  lede,
  code,
  link,
  message,
  kind,
}: {
  title: string;
  lede?: string;
  code: string;
  link: string;
  message: string;
  kind: ReferralKind;
}) {
  const t = serverT(tradeReferrals);
  return (
    <ReferralPanel id={`${kind}-referral`} headingId={`${kind}-share-title`} title={title} raised>
      {lede ? (
        <Muted data-slot="referral-lede" className="max-w-prose">
          {lede}
        </Muted>
      ) : null}
      <p
        data-slot="referral-code"
        className="font-mono text-3xl font-semibold tracking-[0.16em] [overflow-wrap:anywhere] text-brand-ink sm:text-4xl"
      >
        {code}
      </p>
      <label className={cn(FIELD, 'w-full max-w-lg')}>
        <span>{t('yourLink')}</span>
        <input className={cn(CONTROL, 'text-ink-muted')} readOnly value={link} spellCheck={false} />
      </label>
      <Actions>
        <CopyButton text={link} label={t('copyLink')} />
        <a
          href={whatsAppLink(message)}
          className={cta('signal', 'sm')}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('shareWhatsapp')}
        </a>
      </Actions>
    </ReferralPanel>
  );
}

/** How it works, one step to a line. */
export function ReferralTerms({
  view,
  days = PUBLIC_SETTING_DEFAULTS.referralDays,
}: {
  view: Pick<ReferralView, 'kind' | 'terms'>;
  /** `growth.referrals.claim_window_days` in force. */
  days?: number;
}) {
  const t = serverT(tradeReferrals);
  return (
    <ReferralPanel headingId={`${view.kind}-terms-title`} title={t('howItWorks')}>
      <ol className="flex max-w-prose list-decimal flex-col gap-3 pl-6 text-sm leading-relaxed text-ink">
        {referralTermsLines(view, requestLocale(), days).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
    </ReferralPanel>
  );
}

/** The people (or businesses) the code referred: when they joined and where it stands. */
export function ReferralList({ view }: { view: Pick<ReferralView, 'kind' | 'referrals'> }) {
  const t = serverT(tradeReferrals);
  const locale = requestLocale();
  const business = view.kind === 'trade';
  return (
    <ReferralPanel
      headingId={`${view.kind}-referrals-title`}
      title={business ? t('businessesReferred') : t('friendsReferred')}
    >
      {view.referrals.length === 0 ? (
        <Muted>{business ? t('noBusinesses') : t('noFriends')}</Muted>
      ) : (
        <ul className="flex w-full flex-col divide-y divide-border border-t border-border">
          {newestFirst(view.referrals).map((row) => {
            const status = referralStatus(row.status, locale);
            return (
              <li
                key={row.id}
                data-slot="referral-row"
                data-tone={status.tone}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-4"
              >
                <span className="min-w-0 font-semibold text-ink">{referralWho(row, locale)}</span>
                <Badge
                  tone={BADGE_TONE[status.tone]}
                  className="col-start-2 row-span-2 row-start-1 self-center"
                >
                  {status.label}
                </Badge>
                <span className="col-start-1 min-w-0 text-sm text-ink-muted">
                  {referralStatusDetail(row.status, row.kind, locale)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </ReferralPanel>
  );
}

/** Uses someone else's code: a friend's for a person, another business's for a trade account. */
export function ReferralClaimForm({
  action,
  kind,
  defaultCode,
  days = PUBLIC_SETTING_DEFAULTS.referralDays,
}: {
  action: (form: FormData) => Promise<void>;
  kind: 'customer' | 'trade';
  defaultCode: string | null;
  /** `growth.referrals.claim_window_days` in force. */
  days?: number;
}) {
  const t = serverT(tradeReferrals);
  return (
    <form data-ds action={action} className="flex min-w-0 flex-col items-start gap-4">
      <p className={HINT}>
        {kind === 'trade' ? t('claimTrade', { days }) : t('claimCustomer', { days })}
      </p>
      <label className={cn(FIELD, 'w-full max-w-56')}>
        <span>{t('codeLabel')}</span>
        <input
          className={cn(CONTROL, 'font-mono tracking-[0.12em] uppercase')}
          name="code"
          defaultValue={defaultCode ?? ''}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          minLength={8}
          maxLength={8}
          required
        />
      </label>
      <button type="submit" className={cta('outline', 'md')}>
        {t('useCode')}
      </button>
    </form>
  );
}

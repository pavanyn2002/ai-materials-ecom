// A shared cart as its recipient sees it (docs/design/shared-carts.md §1, §3): each line priced now
// at their place, or why it cannot be bought here; the total of what can; and "Approve and pay",
// which copies the lines into their own cart (signed in) or sends them to sign in and back. Also
// the cart's list of what a take skipped. The pages own the data; these only render it. In
// the site's look (TF-UI-40).
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { takeSharedCart } from '../../app/actions/shared-carts';
import { shopSharedCart } from '../../i18n/messages/shop-shared-cart';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { day, rupees } from '../../lib/account/format';
import { signInPath } from '../../lib/account/paths';
import {
  lineField,
  sharedCartPath,
  thingsText,
  type SharedLineView,
  type SharedSummary,
} from '../../lib/storefront/shared-carts';
import { Breakdown } from '../account/ds';
import { cta, TEXT_LINK } from '../ds/styles';
import { BLOCKED, NOTE, SUMMARY, SUMMARY_TITLE } from './shop-ds';

function SharedLineItem({ line }: { line: SharedLineView }) {
  const t = serverT(shopSharedCart);
  return (
    <li
      data-status={line.status}
      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
    >
      <div className="flex min-w-0 flex-col gap-1">
        {line.href ? (
          <Link href={serverHref(line.href)} className={cn(TEXT_LINK, 'break-words')}>
            {line.title}
          </Link>
        ) : (
          <span className="font-medium break-words text-ink">{line.title}</span>
        )}
        <span className="text-sm text-ink-muted">{t('quantity', { quantity: line.quantity })}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-sm sm:items-end sm:text-right">
        {line.totalPaise === null ? (
          <p className="text-danger-fg">{line.problem}</p>
        ) : (
          <>
            {line.unitText ? <p className="text-ink-muted">{line.unitText}</p> : null}
            <p className="text-base font-semibold text-ink tabular-nums">
              {rupees(line.totalPaise)}
            </p>
            {line.delivered ? <p className="text-ink-muted">{line.delivered}</p> : null}
            {line.delivery ? <p className="text-ink-muted">{line.delivery}</p> : null}
          </>
        )}
      </div>
    </li>
  );
}

/** The lines, in the sharer's order. */
export function SharedLines({ lines }: { lines: readonly SharedLineView[] }) {
  const t = serverT(shopSharedCart);
  return (
    <ul
      data-ds
      aria-label={t('linesLabel')}
      className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface"
    >
      {lines.map((line) => (
        <SharedLineItem key={line.variantId} line={line} />
      ))}
    </ul>
  );
}

/** The summary beside the lines: the total of what can be bought, the expiry and the button. */
export function SharedSummaryBox({
  token,
  lines,
  summary,
  expiresAt,
  where,
  signedIn,
}: {
  token: string;
  lines: readonly SharedLineView[];
  summary: SharedSummary;
  expiresAt: string;
  /** "560038, Bengaluru". */
  where: string;
  signedIn: boolean;
}) {
  const t = serverT(shopSharedCart);
  const locale = requestLocale();
  return (
    <aside data-ds className={SUMMARY} aria-labelledby="shared-summary-title">
      <h2 id="shared-summary-title" className={SUMMARY_TITLE}>
        {t('summary')}
      </h2>
      <Breakdown slot="cart-summary-money">
        <div>
          <dt>{t('canDeliver', { where })}</dt>
          <dd>{thingsText(summary.buyable, locale)}</dd>
        </div>
        {summary.unavailable > 0 ? (
          <div>
            <dt>{t('notSoldNow')}</dt>
            <dd>{thingsText(summary.unavailable, locale)}</dd>
          </div>
        ) : null}
        <div data-slot="cart-summary-pay" data-total="">
          <dt>{t('goodsWithGst')}</dt>
          <dd>{rupees(summary.totalPaise)}</dd>
        </div>
      </Breakdown>
      <p className={NOTE}>{t('summaryNote')}</p>
      {summary.buyable === 0 ? (
        <p className={BLOCKED} role="note">
          {t('nothingDeliverable', { where })}
        </p>
      ) : signedIn ? (
        <form action={takeSharedCart} className="flex flex-col gap-2">
          <input type="hidden" name="token" value={token} />
          {lines.map((line) => (
            <input key={line.variantId} type="hidden" name="line" value={lineField(line)} />
          ))}
          <button type="submit" className={cn(cta('signal', 'lg'), 'w-full')}>
            {t('approveAndPay')}
          </button>
          <p className={NOTE}>
            {summary.unavailable > 0
              ? t('addsSome', { things: thingsText(summary.buyable, locale) })
              : t('addsAll')}
          </p>
        </form>
      ) : (
        <div className="flex flex-col gap-2">
          <Link
            href={signInPath(sharedCartPath(token))}
            className={cn(cta('signal', 'lg'), 'w-full')}
          >
            {t('approveAndPay')}
          </Link>
          <p className={NOTE}>{t('signInFirst')}</p>
        </div>
      )}
      <p className={NOTE}>{t('worksUntil', { date: day(expiresAt) })}</p>
    </aside>
  );
}

/**
 * After a take, the products it could not add here, by their catalogue titles; after converting a
 * client board (client-boards.md C5), its approved things left out, each with why.
 */
export function SkippedFromShare({
  products,
  where,
  fromBoard = false,
}: {
  products: readonly { slug: string; title: string; href: string; why?: string | null }[];
  where: string;
  fromBoard?: boolean;
}) {
  if (products.length === 0) return null;
  const t = serverT(shopSharedCart);
  return (
    <section
      data-ds
      aria-labelledby="shared-skipped-title"
      className="flex min-w-0 flex-col gap-2 rounded-container border border-warning-border bg-warning-bg p-4 text-sm text-warning-fg"
    >
      <h2 id="shared-skipped-title" className="text-base font-semibold">
        {t('notAdded')}
      </h2>
      <p>{fromBoard ? t('fromBoard') : t('notSoldShared', { where })}</p>
      {/* The links stay plain anchors; the list styles them. */}
      <ul className="flex list-disc flex-col gap-1 pl-5 [&_a]:rounded-sm [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4 [&_a]:outline-none [&_a:focus-visible]:ring-3 [&_a:focus-visible]:ring-focus-ring [&_a:hover]:no-underline">
        {products.map((p, n) => (
          <li key={`${p.slug}-${n}`} className="break-words">
            <Link href={serverHref(p.href)}>{p.title}</Link>
            {p.why ? `: ${p.why}` : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

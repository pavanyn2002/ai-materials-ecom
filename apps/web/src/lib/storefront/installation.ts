// The installation add-on as the storefront tells it (docs/design/installation.md): a cart line's
// installation in words, why it cannot be had now, what its forms come back with, and an order's
// installations with what happens next. Pure, so tested without a page.
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopInstallation } from '../../i18n/messages/lib-shop-installation';
import { libShopInstallationNotices } from '../../i18n/messages/lib-shop-installation-notices';
import { rupees } from '../account/format';
import type { CartLine } from './cart-view';

export type CartInstallation = NonNullable<CartLine['installation']>;

const unitWords = (unit: string, locale: Locale) => {
  const key = `word_${unit}`;
  return hasKey(libShopInstallation, key) ? translator(locale, libShopInstallation)(key) : unit;
};

/** Why a ticked installation cannot be had now, and what the customer can do (N1, Q2, Q7). */
export const installationUnavailableText = (
  code: NonNullable<CartInstallation['unavailable']>,
  locale: Locale,
): string => translator(locale, libShopInstallation)(code);

/**
 * "Installation of 186.01 sq ft by a verified professional, ₹9,377.48 with GST, and {Brand}'s
 * platform fee ₹500 with GST": the work and the fee as Commerce gives them, never one figure
 * (consumer-protection-2026.md CP7); one figure only from an older Commerce without the lines.
 */
export function installationText(i: CartInstallation, locale: Locale, brand = ''): string {
  if (i.unavailable) return installationUnavailableText(i.unavailable, locale);
  const t = translator(locale, libShopInstallation);
  const what = i.quantity ? `${i.quantity} ${unitWords(i.unit, locale)}` : i.packageName;
  if (i.amountPaise === null) return t('installation', { what });
  if (i.workPaise && i.feePaise && i.feePaise !== '0') {
    return t('installationWithFee', {
      what,
      price: rupees(i.workPaise),
      fee: rupees(i.feePaise),
      brand,
    });
  }
  return t('installationPriced', { what, price: rupees(i.workPaise ?? i.amountPaise) });
}

/** A ticked installation that cannot be had blocks the checkout until it is removed. */
export const installationBlocks = (line: Pick<CartLine, 'installation'>) =>
  Boolean(line.installation?.selected && line.installation.unavailable);

/** Whether a code is one the installation forms come back with (`?cart=` on the cart). */
export const isInstallationNotice = (code: string | undefined): boolean =>
  hasKey(libShopInstallationNotices, code);

/** What the installation forms come back with (`?cart=` on the cart), in words. */
export const installationNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopInstallationNotices, code)
    ? translator(locale, libShopInstallationNotices)(code)
    : null;

/** An installation bought with an order, as its page shows it. */
export interface OrderInstallation {
  jobId: string;
  packageName: string;
  quantity: string;
  unit: string;
  amountPaise: string;
  status: string;
  startsAt: string | null;
}

/** What happens next with an order's installation, in one sentence (installation.md §3). */
export function installationStatusText(
  i: Pick<OrderInstallation, 'status' | 'startsAt'>,
  delivered: boolean,
  when: (at: string) => string,
  locale: Locale,
): string {
  const t = translator(locale, libShopInstallation);
  switch (i.status) {
    case 'pending_payment':
      return t('pendingPayment');
    case 'unscheduled':
      return delivered ? t('goodsHere') : t('paidHeld');
    case 'paid':
    case 'assigned':
      return i.startsAt ? t('bookedFor', { when: when(i.startsAt) }) : t('bookedYourTime');
    case 'accepted':
      return i.startsAt ? t('comingOn', { when: when(i.startsAt) }) : t('comingAsBooked');
    case 'completed':
      return t('completed');
    case 'issue':
      return t('issue');
    case 'approved':
    case 'settling':
    case 'released':
      return t('donePaid');
    case 'refunding':
      return t('refunding');
    case 'refunded':
      return t('refunded');
    default:
      return t('cancelled');
  }
}

/** "186.01 sq ft". */
export const installedText = (i: Pick<OrderInstallation, 'quantity' | 'unit'>, locale: Locale) =>
  `${i.quantity} ${unitWords(i.unit, locale)}`;

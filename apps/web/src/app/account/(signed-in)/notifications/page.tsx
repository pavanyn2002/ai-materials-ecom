// The customer's notification choices (docs/design/notification-preferences.md §7) and the devices
// that get them (docs/design/pwa.md §6): this device's switch, then every device. In the site's
// look (TF-UI-12), around @brand/ui's device parts.
import { PushDeviceList } from '@brand/ui';
import type { Metadata } from 'next';
import { DevicePush } from '../../../../components/account/device-push';
import { AccountHead, AccountPage, LegacyPanel, Notice } from '../../../../components/account/ds';
import { NotificationsView } from '../../../../components/account/notifications-view';
import { accountNotifications } from '../../../../i18n/messages/account-notifications';
import { uiDevices } from '../../../../i18n/messages/ui';
import { getLocale, getT } from '../../../../i18n/server';
import { runtimeBrand } from '../../../../lib/brand';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { comms, requireCustomer } from '../../../../lib/account/session';
import { removeDevice } from './actions';
import { messagesIn } from '../../../../i18n/catalogue';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountNotifications);
  return { title: t('metaTitle') };
}

type Search = Promise<{ notice?: string; error?: string }>;

export default async function NotificationsPage({ searchParams }: { searchParams: Search }) {
  const customer = await requireCustomer('/account/notifications');
  const [{ notice, error }, view, listed, brand, locale, t] = await Promise.all([
    searchParams,
    comms(customer.token).GET('/v1/me/preferences'),
    comms(customer.token).GET('/v1/me/push-subscriptions'),
    runtimeBrand(),
    getLocale(),
    getT(accountNotifications),
  ]);
  if (!view.data) throw new Error(`preferences failed with HTTP ${view.response.status}`);
  const devices = listed.data?.devices ?? [];
  const names = { web: brand.names.product, pro: brand.names.pro, seller: brand.names.seller };
  return (
    <AccountPage hostsLegacy>
      <AccountHead title={t('title')} />
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {/* The push switch and the device list are @brand/ui's, shared with the other apps. */}
      <LegacyPanel id="this-device" title={t('thisDevice')}>
        <DevicePush appName={brand.names.product} registered={devices.map((d) => d.device)} />
        {listed.data ? (
          <PushDeviceList
            devices={devices}
            appNames={names}
            remove={removeDevice}
            text={messagesIn(locale, uiDevices)}
          />
        ) : (
          <Notice tone="warning" role="note">
            {t('devicesUnread')}
          </Notice>
        )}
      </LegacyPanel>
      <NotificationsView view={view.data} />
    </AccountPage>
  );
}

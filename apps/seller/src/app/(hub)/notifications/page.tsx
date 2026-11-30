// The signed-in person's notification choices (docs/design/notification-preferences.md §7) and
// the devices that get them (docs/design/pwa.md §6): this device's switch, then every device.
// In the app's look (TF-UI-40): the page hosts @brand/ui's push switch and device list (not yet
// rebuilt), so the device part is a legacy panel and the rest are `data-ds` blocks of their own.
import { PushDeviceList } from '@brand/ui';
import { LegacyPanel } from '@brand/site-ui';
import type { Metadata } from 'next';
import { DevicePush } from '../../../components/device-push';
import { Alert, Done, HubHead, NotDone, Page } from '../../../components/ds';
import { NotificationsForm } from '../../../components/notifications-form';
import { runtimeBrand } from '../../../lib/brand';
import { errorText, noticeText } from '../../../lib/messages';
import { comms, requireSeller } from '../../../lib/session';
import { agreeToMarketing, removeDevice, savePreferences } from './actions';

export const metadata: Metadata = { title: 'Notifications' };

type Search = Promise<Record<string, string | undefined>>;

export default async function NotificationsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/notifications');
  const [view, listed, brand] = await Promise.all([
    comms(seller.token).GET('/v1/me/preferences'),
    comms(seller.token).GET('/v1/me/push-subscriptions'),
    runtimeBrand(),
  ]);
  if (!view.data) throw new Error(`preferences failed with HTTP ${view.response.status}`);
  const devices = listed.data?.devices ?? [];
  const names = { web: brand.names.product, pro: brand.names.pro, seller: brand.names.seller };
  return (
    <Page hostsLegacy>
      <HubHead title="Notifications" />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <LegacyPanel id="this-device" title="This device">
        <DevicePush appName={brand.names.seller} registered={devices.map((d) => d.device)} />
        {listed.data ? (
          <PushDeviceList devices={devices} appNames={names} remove={removeDevice} />
        ) : (
          <Alert tone="warning">Your devices could not be read; try again.</Alert>
        )}
      </LegacyPanel>
      <NotificationsForm
        view={view.data}
        save={savePreferences}
        agree={agreeToMarketing}
        agreed={params.notice === 'marketing_on'}
      />
    </Page>
  );
}

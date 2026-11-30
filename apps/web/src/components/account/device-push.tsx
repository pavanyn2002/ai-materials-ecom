'use client';
// "This device" on the notifications page (docs/design/pwa.md §6): the shared switch, with the
// page read again after a change so the device list below shows it.
import { PushSwitch } from '@brand/ui';
import { useRouter } from 'next/navigation';
import { useLocale } from '../../i18n/client';
import { uiPush } from '../../i18n/messages/ui';
import { messagesIn } from '../../i18n/catalogue';

export function DevicePush({ appName, registered }: { appName: string; registered: string[] }) {
  const router = useRouter();
  const locale = useLocale();
  return (
    <PushSwitch
      appName={appName}
      registered={registered}
      onChange={() => router.refresh()}
      text={messagesIn(locale, uiPush)}
    />
  );
}

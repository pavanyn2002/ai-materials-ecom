'use client';
// "This device" on the notifications page (docs/design/pwa.md §6): the shared switch, with the
// page read again after a change so the device list below shows it.
import { PushSwitch } from '@brand/ui';
import { useRouter } from 'next/navigation';

export function DevicePush({ appName, registered }: { appName: string; registered: string[] }) {
  const router = useRouter();
  return <PushSwitch appName={appName} registered={registered} onChange={() => router.refresh()} />;
}

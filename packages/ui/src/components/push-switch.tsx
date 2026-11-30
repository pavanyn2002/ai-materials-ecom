'use client';
// "This device" on the notifications pages (docs/design/pwa.md §6): turns web push on or off for
// the browser the page runs in, through the app's own `/api/push` route, and says in words why it
// cannot when it cannot (not supported, an iPhone outside the installed app, blocked).
import { useEffect, useState } from 'react';
import {
  deviceLabel,
  endpointHash,
  keyBytes,
  pushEnvironment,
  subscriptionBody,
  type PushWindow,
} from '../pwa/push';
import { formatMessage } from '../i18n/format';
import { Button } from './primitives';

/** The switch's words, English by default; apps pass their language's (R3-02, i18n.md). */
export const PUSH_TEXT = {
  unsupported: 'This browser cannot show notifications.',
  installFirst:
    'On iPhone, notifications come to the installed app: tap Share, then Add to Home Screen, and open {appName} from there.',
  blocked:
    'Notifications are blocked for this site. Allow them in your browser’s settings, then come back.',
  on: 'This device gets notifications.',
  off: 'This device does not get notifications.',
  failed: 'That did not work. Check your signal and try again.',
  checking: 'Checking this device…',
  turnOn: 'Get notifications on this device',
  turnOff: 'Stop notifications on this device',
};
export type PushText = typeof PUSH_TEXT;

export type PushState =
  'checking' | 'unsupported' | 'install-first' | 'blocked' | 'off' | 'on' | 'failed';

export interface PushSwitchProps {
  /** The app's display name, for the iPhone steps. */
  appName: string;
  /** The hashes of the person's registered devices (the device list's `device`). */
  registered: readonly string[];
  /** The app's own route: GET the key, POST to register, DELETE to stop. */
  endpoint?: string;
  /** Called after a change, so the page can read the device list again. */
  onChange?: () => void;
  /** For tests: the hash's digest. */
  subtle?: SubtleCrypto;
  /** The words in the page's language (`installFirst` takes `{appName}`). */
  text?: Partial<PushText> | undefined;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  return existing ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/** Where push stands before the person presses anything. */
async function initialState(
  registered: readonly string[],
  subtle: SubtleCrypto | undefined,
): Promise<PushState> {
  const env = pushEnvironment(window as unknown as PushWindow);
  if (!env.supported) return env.ios && !env.standalone ? 'install-first' : 'unsupported';
  if (env.permission === 'denied') return 'blocked';
  const current = await navigator.serviceWorker.getRegistration();
  const subscription = await current?.pushManager.getSubscription();
  if (!subscription || env.permission !== 'granted') return 'off';
  return registered.includes(await endpointHash(subscription.endpoint, subtle)) ? 'on' : 'off';
}

/** Asks, subscribes and registers; the state that results. */
async function turnOn(endpoint: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'off';
  const key = await fetch(endpoint, { headers: { accept: 'application/json' } });
  if (!key.ok) return 'failed';
  const { publicKey } = (await key.json()) as { publicKey: string };
  const worker = await registration();
  const subscription =
    (await worker.pushManager.getSubscription()) ??
    (await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const body = { ...subscriptionBody(subscription), label: deviceLabel(navigator.userAgent) };
  const saved = await fetch(endpoint, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  return saved.ok ? 'on' : 'failed';
}

/** Forgets this browser in Comms, then in the browser. */
async function turnOff(endpoint: string): Promise<PushState> {
  const worker = await navigator.serviceWorker.getRegistration();
  const subscription = await worker?.pushManager.getSubscription();
  if (!subscription) return 'off';
  const removed = await fetch(endpoint, {
    method: 'DELETE',
    headers: JSON_HEADERS,
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  // Already forgotten (another device removed it) is as good as removed.
  if (!removed.ok && removed.status !== 404) return 'failed';
  await subscription.unsubscribe();
  return 'off';
}

const said = (state: PushState, appName: string, words: PushText): string => {
  switch (state) {
    case 'unsupported':
      return words.unsupported;
    case 'install-first':
      return formatMessage('en', words.installFirst, { appName });
    case 'blocked':
      return words.blocked;
    case 'on':
      return words.on;
    case 'off':
      return words.off;
    case 'failed':
      return words.failed;
    default:
      return words.checking;
  }
};

export function PushSwitch({
  appName,
  registered,
  endpoint = '/api/push',
  onChange,
  subtle,
  text,
}: PushSwitchProps) {
  const words = { ...PUSH_TEXT, ...text };
  const [state, setState] = useState<PushState>('checking');
  const [busy, setBusy] = useState(false);
  const key = registered.join(',');

  useEffect(() => {
    let live = true;
    initialState(key ? key.split(',') : [], subtle)
      .catch((): PushState => 'failed')
      .then((next) => {
        if (live) setState(next);
      });
    return () => {
      live = false;
    };
  }, [key, subtle]);

  async function change(to: 'on' | 'off') {
    setBusy(true);
    const next = await (to === 'on' ? turnOn(endpoint) : turnOff(endpoint)).catch(
      () => 'failed' as const,
    );
    setBusy(false);
    setState(next);
    if (next !== 'failed') onChange?.();
  }

  const canTurnOn = state === 'off' || state === 'failed';
  return (
    <div className="ui-push">
      <p className="ui-push__state" role="status" aria-live="polite">
        {said(state, appName, words)}
      </p>
      {canTurnOn ? (
        <Button loading={busy} onClick={() => void change('on')}>
          {words.turnOn}
        </Button>
      ) : null}
      {state === 'on' ? (
        <Button variant="secondary" loading={busy} onClick={() => void change('off')}>
          {words.turnOff}
        </Button>
      ) : null}
    </div>
  );
}

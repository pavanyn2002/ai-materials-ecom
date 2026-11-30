// What the installable apps need from the browser for web push (docs/design/pwa.md §4, §6): whether
// it can push here, the VAPID key as bytes, the subscription as Comms takes it, the device's name
// and the hash a page finds its own device by. Plain functions, callable on the server too.

/** Where push stands in this browser, before asking anything. */
export interface PushEnvironment {
  /** Service worker, Push API and notifications all present. */
  supported: boolean;
  /** An iPhone or iPad: push reaches only the app installed on the Home Screen (iOS 16.4+). */
  ios: boolean;
  /** Running as the installed app. */
  standalone: boolean;
  permission: NotificationPermission | 'unsupported';
}

/** The parts of `window` push depends on, so tests can hand in their own. */
export interface PushWindow {
  navigator: Navigator & { standalone?: boolean };
  matchMedia?: (query: string) => { matches: boolean };
  Notification?: { permission: NotificationPermission };
  PushManager?: unknown;
}

/** iPhone, iPad, or an iPad asking for the desktop site (a Mac with touch). */
export function isIos(userAgent: string, maxTouchPoints = 0): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** Safari itself on an iPhone or iPad: the only browser there that installs to the Home Screen. */
export const isIosSafari = (userAgent: string, maxTouchPoints = 0): boolean =>
  isIos(userAgent, maxTouchPoints) &&
  /Safari\//.test(userAgent) &&
  !/CriOS|FxiOS|EdgiOS/.test(userAgent);

export function pushEnvironment(win: PushWindow): PushEnvironment {
  const nav = win.navigator;
  const supported = 'serviceWorker' in nav && Boolean(win.PushManager) && Boolean(win.Notification);
  const standalone =
    nav.standalone === true || Boolean(win.matchMedia?.('(display-mode: standalone)').matches);
  return {
    supported,
    ios: isIos(nav.userAgent, nav.maxTouchPoints),
    standalone,
    permission: win.Notification ? win.Notification.permission : 'unsupported',
  };
}

/** A base64url VAPID public key as the bytes `pushManager.subscribe` takes. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** What Comms keeps of a browser's subscription: the endpoint and its two keys. */
export interface SubscriptionBody {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export function subscriptionBody(subscription: Pick<PushSubscription, 'toJSON'>): SubscriptionBody {
  const json = subscription.toJSON();
  return {
    endpoint: json.endpoint ?? '',
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  };
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(A|iOS)?\//, 'Edge'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/OPR\//, 'Opera'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Android/, 'Android'],
  [/iPhone|iPod/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/CrOS/, 'ChromeOS'],
  [/Windows/, 'Windows'],
  [/Macintosh/, 'Mac'],
  [/Linux/, 'Linux'],
];

/** "Chrome on Android": the name the device list shows. Letters and spaces only. */
export function deviceLabel(userAgent: string): string {
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Browser';
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/**
 * The hash Comms lists a device by: SHA-256 of its endpoint, base64url, 22 characters. A page finds
 * which listed device is the browser it runs in without the endpoint ever leaving Comms.
 */
export async function endpointHash(
  endpoint: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<string> {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return base64url(new Uint8Array(digest)).slice(0, 22);
}

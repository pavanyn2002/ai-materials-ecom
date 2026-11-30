// The installable apps' shared parts (docs/design/pwa.md §6, A7): push on this device and why
// not, the device list, the install prompt, the in-app camera and the plain rules behind them.
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CameraCapture,
  deviceLabel,
  endpointHash,
  frameSize,
  InstallPrompt,
  INSTALL_SNOOZE_DAYS,
  isIos,
  isIosSafari,
  keyBytes,
  PushDeviceList,
  pushEnvironment,
  PushSwitch,
  subscriptionBody,
} from '../src/index';

const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/this-phone';
const VAPID =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; moto g) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1';

const setUserAgent = (value: string) =>
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value });

/** A browser with a service worker and a push service that remembers one subscription. */
function fakeBrowser(permission: NotificationPermission = 'default', existing = false) {
  const subscription = {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } }),
    unsubscribe: vi.fn(async () => {
      held = null;
      return true;
    }),
  };
  let held: typeof subscription | null = existing ? subscription : null;
  const pushManager = {
    getSubscription: vi.fn(async () => held),
    subscribe: vi.fn(async () => (held = subscription)),
  };
  const registration = { pushManager };
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => registration),
      register: vi.fn(async () => registration),
    },
  });
  const notification = {
    permission,
    requestPermission: vi.fn(async () => {
      notification.permission = 'granted';
      return 'granted' as NotificationPermission;
    }),
  };
  Object.assign(window, { PushManager: function PushManager() {}, Notification: notification });
  return { subscription, pushManager, notification };
}

const answers = (status = 201) =>
  vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method
      ? new Response(null, { status: init.method === 'DELETE' ? 204 : status })
      : Response.json({ publicKey: VAPID }),
  );

beforeEach(() => setUserAgent(ANDROID));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const key of ['serviceWorker']) Reflect.deleteProperty(window.navigator, key);
  for (const key of ['PushManager', 'Notification']) Reflect.deleteProperty(window, key);
  window.localStorage.clear();
});

describe('the plain rules', () => {
  it('tell iPhones, their Safari and an installed app apart', () => {
    expect(isIos(IPHONE)).toBe(true);
    expect(isIos(ANDROID)).toBe(false);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605.1', 5)).toBe(true);
    expect(isIosSafari(IPHONE)).toBe(true);
    expect(isIosSafari(IPHONE_CHROME)).toBe(false);
    const env = pushEnvironment({
      navigator: { userAgent: IPHONE, maxTouchPoints: 5, standalone: true } as never,
    });
    expect(env).toEqual({
      supported: false,
      ios: true,
      standalone: true,
      permission: 'unsupported',
    });
  });

  it('name a device by its browser and system', () => {
    expect(deviceLabel(ANDROID)).toBe('Chrome on Android');
    expect(deviceLabel(IPHONE)).toBe('Safari on iPhone');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/131.0')).toBe(
      'Firefox on Windows',
    );
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36 Edg/130.0')).toBe(
      'Edge on Windows',
    );
    expect(deviceLabel('curl/8')).toBe('Browser');
  });

  it('turn the key into bytes, the subscription into what Comms keeps, the endpoint into a hash', async () => {
    expect(keyBytes(VAPID)).toHaveLength(65);
    expect(keyBytes(VAPID)[0]).toBe(4);
    expect(
      subscriptionBody({
        toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'k', auth: 'a' } }),
      }),
    ).toEqual({ endpoint: ENDPOINT, keys: { p256dh: 'k', auth: 'a' } });
    expect(subscriptionBody({ toJSON: () => ({}) })).toEqual({
      endpoint: '',
      keys: { p256dh: '', auth: '' },
    });
    // The same value Comms lists a device by (services/comms/test/push.test.ts).
    expect(await endpointHash('abc', subtle)).toBe('ungWv48Bz-pBQUDeXa4iI7');
  });

  it('fit a camera frame within the longer side, never enlarging it', () => {
    expect(frameSize(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(frameSize(640, 480)).toEqual({ width: 640, height: 480 });
  });
});

describe('push on this device', () => {
  const status = () => screen.getByRole('status');

  it('says when the browser cannot, or must be installed first on an iPhone', async () => {
    const { unmount } = render(<PushSwitch appName="Pro" registered={[]} subtle={subtle} />);
    await waitFor(() =>
      expect(status().textContent).toBe('This browser cannot show notifications.'),
    );
    unmount();
    setUserAgent(IPHONE);
    render(<PushSwitch appName="Pro" registered={[]} subtle={subtle} />);
    await waitFor(() => expect(status().textContent).toContain('Add to Home Screen, and open Pro'));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says when notifications are blocked', async () => {
    fakeBrowser('denied');
    render(<PushSwitch appName="Pro" registered={[]} subtle={subtle} />);
    await waitFor(() => expect(status().textContent).toContain('blocked for this site'));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks, subscribes with the key and registers this device, then stops again', async () => {
    const browser = fakeBrowser();
    const fetch = answers();
    vi.stubGlobal('fetch', fetch);
    const onChange = vi.fn();
    render(<PushSwitch appName="Pro" registered={[]} subtle={subtle} onChange={onChange} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Get notifications on this device' }),
    );
    await waitFor(() => expect(status().textContent).toBe('This device gets notifications.'));

    expect(browser.notification.requestPermission).toHaveBeenCalled();
    const [options] = browser.pushManager.subscribe.mock.calls[0] as unknown as [
      { userVisibleOnly: boolean; applicationServerKey: Uint8Array },
    ];
    expect(options.userVisibleOnly).toBe(true);
    expect(options.applicationServerKey).toHaveLength(65);
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(post?.[0]).toBe('/api/push');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      endpoint: ENDPOINT,
      keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
      label: 'Chrome on Android',
    });
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Stop notifications on this device' }));
    await waitFor(() =>
      expect(status().textContent).toBe('This device does not get notifications.'),
    );
    const removed = fetch.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(JSON.parse(String(removed?.[1]?.body))).toEqual({ endpoint: ENDPOINT });
    expect(browser.subscription.unsubscribe).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('shows on for a browser this person registered, off for one registered to someone else', async () => {
    fakeBrowser('granted', true);
    const mine = await endpointHash(ENDPOINT, subtle);
    const { unmount } = render(<PushSwitch appName="Pro" registered={[mine]} subtle={subtle} />);
    await waitFor(() => expect(status().textContent).toBe('This device gets notifications.'));
    unmount();
    render(<PushSwitch appName="Pro" registered={['someone-else']} subtle={subtle} />);
    await waitFor(() =>
      expect(status().textContent).toBe('This device does not get notifications.'),
    );
  });

  it('says so when registering fails, and offers to try again', async () => {
    fakeBrowser();
    vi.stubGlobal('fetch', answers(500));
    render(<PushSwitch appName="Pro" registered={[]} subtle={subtle} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Get notifications on this device' }),
    );
    await waitFor(() => expect(status().textContent).toContain('That did not work'));
    expect(screen.getByRole('button', { name: 'Get notifications on this device' })).toBeTruthy();
  });
});

describe('the device list', () => {
  const NAMES = { web: 'Brand', pro: 'Brand Pro', seller: 'Brand Seller Hub' };

  it('lists each device with its app, the last notification and a way to remove it', () => {
    const remove = vi.fn();
    render(
      <PushDeviceList
        appNames={NAMES}
        remove={remove}
        devices={[
          {
            id: 'psb_1',
            app: 'pro',
            label: 'Chrome on Android',
            thisSession: true,
            lastUsedAt: '2026-10-25T06:00:00.000Z',
          },
          { id: 'psb_2', app: 'web', label: null, thisSession: false, lastUsedAt: null },
        ]}
      />,
    );
    expect(screen.getByText('This device')).toBeTruthy();
    expect(screen.getByText('Brand Pro · Last notified 25 Oct 2026')).toBeTruthy();
    expect(screen.getByText('Brand · Not notified yet')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Remove A browser (Brand)' });
    const form = button.closest('form')!;
    expect(new FormData(form).get('deviceId')).toBe('psb_2');
  });

  it('says when there is none', () => {
    render(<PushDeviceList appNames={NAMES} remove={vi.fn()} devices={[]} />);
    expect(screen.getByText(/None yet/)).toBeTruthy();
  });
});

describe('the install prompt', () => {
  const offerInstall = () => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: vi.fn(async () => undefined),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
    });
    act(() => {
      window.dispatchEvent(event);
    });
    return event;
  };

  it('offers installing once the browser does, and asks the browser on Install', async () => {
    render(<InstallPrompt appName="Pro" storageKey="pro-install" />);
    expect(screen.queryByRole('complementary')).toBeNull();
    const event = offerInstall();
    expect(event.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(event.prompt).toHaveBeenCalled());
    expect(screen.queryByRole('complementary')).toBeNull();
    // Dismissed in the browser's own dialog: not offered again for a while.
    await waitFor(() => expect(window.localStorage.getItem('pro-install')).not.toBeNull());
  });

  it('stays away for 30 days after Not now, then comes back', () => {
    let now = 1_000_000;
    const clock = () => now;
    const first = render(<InstallPrompt appName="Pro" storageKey="pro-install" now={clock} />);
    offerInstall();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    first.unmount();

    now += (INSTALL_SNOOZE_DAYS - 1) * 86_400_000;
    const second = render(<InstallPrompt appName="Pro" storageKey="pro-install" now={clock} />);
    offerInstall();
    expect(screen.queryByRole('complementary')).toBeNull();
    second.unmount();

    now += 2 * 86_400_000;
    render(<InstallPrompt appName="Pro" storageKey="pro-install" now={clock} />);
    offerInstall();
    expect(screen.getByRole('complementary', { name: 'Install Pro' })).toBeTruthy();
  });

  it('gives an iPhone’s Safari the Home Screen steps, and nothing in the installed app', () => {
    setUserAgent(IPHONE);
    const { unmount } = render(<InstallPrompt appName="Pro" storageKey="pro-install" />);
    expect(screen.getByRole('complementary').textContent).toContain('tap Share');
    unmount();
    Object.defineProperty(window.navigator, 'standalone', { configurable: true, value: true });
    render(<InstallPrompt appName="Pro" storageKey="pro-install" />);
    expect(screen.queryByRole('complementary')).toBeNull();
    Reflect.deleteProperty(window.navigator, 'standalone');
  });
});

describe('the camera (A7)', () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };

  beforeEach(() => {
    track.stop.mockClear();
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
      configurable: true,
      get: () => 4000,
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
      configurable: true,
      get: () => 3000,
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
      done(new Blob(['jpeg'], { type: 'image/jpeg' })),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window.navigator, 'mediaDevices');
  });

  const withCamera = (getUserMedia: () => Promise<unknown>) =>
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(getUserMedia) },
    });

  it('opens the back camera, hands over each photo as a JPEG, and stops on Done', async () => {
    withCamera(async () => stream);
    const onCapture = vi.fn();
    render(<CameraCapture onCapture={onCapture} now={() => 42} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the camera' }));
    const take = await screen.findByRole('button', { name: 'Take photo' });
    const asked = vi.mocked(navigator.mediaDevices.getUserMedia).mock.calls[0];
    expect(asked?.[0]).toEqual({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    fireEvent.click(take);
    await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));
    const photo = onCapture.mock.calls[0]?.[0] as File;
    expect(photo.type).toBe('image/jpeg');
    expect(photo.name).toBe('photo-42.jpg');
    expect(screen.getByRole('status').textContent).toBe('1 taken');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Use the camera' })).toBeTruthy();
  });

  it('stops the camera when the page goes away', async () => {
    withCamera(async () => stream);
    const { unmount } = render(<CameraCapture onCapture={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the camera' }));
    await screen.findByRole('button', { name: 'Take photo' });
    unmount();
    expect(track.stop).toHaveBeenCalled();
  });

  it('stops a camera that answers only after the page went away', async () => {
    let grant: (value: unknown) => void = () => undefined;
    const granted = new Promise((resolve) => {
      grant = resolve;
    });
    withCamera(() => granted);
    const { unmount } = render(<CameraCapture onCapture={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the camera' }));
    unmount();
    await act(async () => grant(stream));
    expect(track.stop).toHaveBeenCalled();
  });

  it('offers the camera app when the camera is refused or missing', async () => {
    withCamera(async () => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    const onCapture = vi.fn();
    const { unmount } = render(<CameraCapture onCapture={onCapture} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the camera' }));
    const fallback = await screen.findByLabelText('Use the phone’s camera app instead');
    expect(fallback.getAttribute('capture')).toBe('environment');
    const file = new File(['x'], 'site.jpg', { type: 'image/jpeg' });
    fireEvent.change(fallback, { target: { files: [file] } });
    expect(onCapture).toHaveBeenCalledWith(file);
    unmount();

    Reflect.deleteProperty(window.navigator, 'mediaDevices');
    render(<CameraCapture onCapture={onCapture} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the camera' }));
    expect(await screen.findByText(/The camera cannot open here/)).toBeTruthy();
  });
});

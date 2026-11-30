// "Devices that get notifications" on the notifications pages (docs/design/pwa.md §6): each of
// the person's devices from Comms with the app it is for and when it was last notified, the one
// this sign-in registered marked, and a form to remove each. No hooks: it renders on the server,
// and the remove form posts to the page's server action.
import { formatMessage } from '../i18n/format';

/** The list's words, English by default; apps pass their language's (R3-02, i18n.md). */
export const DEVICES_TEXT = {
  title: 'Devices that get notifications',
  empty: 'None yet. Turn notifications on above on each phone or computer you use.',
  browser: 'A browser',
  thisDevice: 'This device',
  lastNotified: 'Last notified {date}',
  never: 'Not notified yet',
  remove: 'Remove',
  removeLabel: 'Remove {name} ({app})',
};
export type DevicesText = typeof DEVICES_TEXT;

export type PushDeviceApp = 'web' | 'pro' | 'seller';

export interface PushDevice {
  id: string;
  app: PushDeviceApp;
  label: string | null;
  /** Registered by the session showing the page. */
  thisSession: boolean;
  lastUsedAt: string | null;
}

export interface PushDeviceListProps {
  devices: readonly PushDevice[];
  /** The apps' names as the brand calls them. */
  appNames: Record<PushDeviceApp, string>;
  /** The server action that removes the device whose id the form posts as `deviceId`. */
  remove: (form: FormData) => void | Promise<void>;
  /** The words in the page's language (`{date}`, `{name}`, `{app}`); dates stay en-IN. */
  text?: Partial<DevicesText> | undefined;
}

const DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

const lastNotified = (at: string | null, words: DevicesText) =>
  at ? formatMessage('en', words.lastNotified, { date: DAY.format(new Date(at)) }) : words.never;

export function PushDeviceList({ devices, appNames, remove, text }: PushDeviceListProps) {
  const words = { ...DEVICES_TEXT, ...text };
  return (
    <section className="ui-push-devices" aria-labelledby="push-devices-title">
      <h2 id="push-devices-title" className="ui-push-devices__title">
        {words.title}
      </h2>
      {devices.length === 0 ? (
        <p className="ui-push-devices__empty">{words.empty}</p>
      ) : (
        <ul className="ui-push-devices__list">
          {devices.map((device) => {
            const name = device.label ?? words.browser;
            return (
              <li key={device.id} className="ui-push-devices__item">
                <div>
                  <strong>{name}</strong>{' '}
                  {device.thisSession ? (
                    <span className="ui-badge ui-badge--info">{words.thisDevice}</span>
                  ) : null}
                  <p className="ui-push-devices__meta">
                    {appNames[device.app]} · {lastNotified(device.lastUsedAt, words)}
                  </p>
                </div>
                <form action={remove}>
                  <input type="hidden" name="deviceId" value={device.id} />
                  <button
                    type="submit"
                    className="ui-button ui-button--ghost ui-button--sm"
                    aria-label={formatMessage('en', words.removeLabel, {
                      name,
                      app: appNames[device.app],
                    })}
                  >
                    {words.remove}
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

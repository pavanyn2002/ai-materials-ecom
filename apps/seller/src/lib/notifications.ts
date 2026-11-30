// Notification preferences (docs/design/notification-preferences.md §7): the kinds and channels
// on the form, the form read back, and the quiet hours in words. Comms checks every rule (N1–N3);
// the same file is in web and the other partner app.
import type { CommsPaths } from '@platform/contracts/clients/comms';

export type PreferencesView =
  CommsPaths['/v1/me/preferences']['get']['responses'][200]['content']['application/json'];
export type Preference = PreferencesView['preferences'][number];
type Category = Preference['category'];
type Channel = Preference['channel'];

/** The kinds a person chooses for, in order; security messages always come and are not listed. */
export const KINDS: { category: Category; title: string; hint: string }[] = [
  {
    category: 'transactional',
    title: 'Orders, payments and work',
    hint: 'Keep at least one. If none of yours suits a message, it comes the usual way.',
  },
  {
    category: 'lifecycle',
    title: 'Reminders and rewards',
    hint: 'Waits for the morning at night.',
  },
  { category: 'marketing', title: 'Offers and news', hint: 'Only with your agreement.' },
];

export const CHANNEL_NAMES: Record<Channel, string> = {
  email: 'Email',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  push: 'Browser',
};

const CATEGORIES = new Set<string>(KINDS.map((k) => k.category));
const CHANNELS = new Set<string>(Object.keys(CHANNEL_NAMES));

/** A box's name, and the value of the hidden `shown` field that lists it. */
export const field = (category: Category, channel: Channel) => `${category}:${channel}`;

/** The channels in the order Comms lists them. */
export const channelsOf = (view: PreferencesView): Channel[] => [
  ...new Set(view.preferences.map((p) => p.channel)),
];

/** Whether a box is ticked, from what Comms holds. */
export const isOn = (view: PreferencesView, category: Category, channel: Channel) =>
  view.preferences.some((p) => p.category === category && p.channel === channel && p.enabled);

/**
 * The change a submitted form asks for: every box it showed, ticked or not. Boxes it did not show
 * (marketing without consent) are left alone; unknown names are dropped.
 */
export function preferencesFrom(form: FormData): Preference[] {
  const shown = new Set(form.getAll('shown').map(String));
  return [...shown].flatMap((name) => {
    const [category = '', channel = ''] = name.split(':');
    if (!CATEGORIES.has(category) || !CHANNELS.has(channel)) return [];
    return [
      {
        category: category as Category,
        channel: channel as Channel,
        enabled: form.get(name) === 'on',
      },
    ];
  });
}

/** "21:00 to 08:00 India Standard Time", from Comms' settings. */
export function quietHoursText(quiet: PreferencesView['quietHours'], now = new Date()): string {
  const zone = new Intl.DateTimeFormat('en-IN', { timeZone: quiet.timeZone, timeZoneName: 'long' })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName')?.value;
  return `${quiet.start} to ${quiet.end} ${zone ?? quiet.timeZone}`;
}

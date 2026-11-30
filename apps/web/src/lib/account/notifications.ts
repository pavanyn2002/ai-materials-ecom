// Notification preferences (docs/design/notification-preferences.md §7): the kinds and channels
// on the form, the form read back, and the quiet hours in words. Comms checks every rule (N1–N3);
// the same file is in Pro and Seller Hub, which give marketing consent on their page.
import type { CommsPaths } from '@platform/contracts/clients/comms';
import { languageTag } from '@platform/contracts/locales';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountNotifications } from '../../i18n/messages/lib-account-notifications';

export type PreferencesView =
  CommsPaths['/v1/me/preferences']['get']['responses'][200]['content']['application/json'];
export type Preference = PreferencesView['preferences'][number];
type Category = Preference['category'];
type Channel = Preference['channel'];

const t = (locale: Locale) => translator(locale, libAccountNotifications);

/** The kinds a person chooses for, in order; security messages always come and are not listed. */
const KIND_CATEGORIES = [
  'transactional',
  'lifecycle',
  'marketing',
] as const satisfies readonly Category[];

/** The kinds in words, in order. */
export const notificationKinds = (
  locale: Locale,
): { category: Category; title: string; hint: string }[] =>
  KIND_CATEGORIES.map((category) => ({
    category,
    title: t(locale)(`title.${category}`),
    hint: t(locale)(`hint.${category}`),
  }));

const CHANNEL_CODES = ['email', 'sms', 'whatsapp', 'push'] as const satisfies readonly Channel[];

/** A channel's name. */
export const channelName = (channel: Channel, locale: Locale): string =>
  t(locale)(`channel.${channel}`);

const CATEGORIES = new Set<string>(KIND_CATEGORIES);
const CHANNELS = new Set<string>(CHANNEL_CODES);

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
export function quietHoursText(
  quiet: PreferencesView['quietHours'],
  locale: Locale,
  now = new Date(),
): string {
  const zone = new Intl.DateTimeFormat(languageTag(locale), {
    timeZone: quiet.timeZone,
    timeZoneName: 'long',
  })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName')?.value;
  return t(locale)('quietHours', {
    start: quiet.start,
    end: quiet.end,
    zone: zone ?? quiet.timeZone,
  });
}

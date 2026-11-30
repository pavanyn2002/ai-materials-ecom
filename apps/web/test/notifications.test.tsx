// The customer's notification choices (notification-preferences.md §7): the form read back, the
// quiet hours in words from Comms, and marketing's boxes waiting for consent.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/notifications/actions', () => ({
  savePreferences: async () => undefined,
}));

const { preferencesFrom, quietHoursText } = await import('../src/lib/account/notifications');
const { NotificationsView } = await import('../src/components/account/notifications-view');

const CHANNELS = ['email', 'sms', 'whatsapp', 'push'] as const;
const view = (marketingConsent: boolean) => ({
  marketingConsent,
  quietHours: { start: '21:00', end: '08:00', timeZone: 'Asia/Kolkata' },
  preferences: (['security', 'transactional', 'lifecycle', 'marketing'] as const).flatMap(
    (category) =>
      CHANNELS.map((channel) => ({
        category,
        channel,
        enabled: category !== 'marketing' && !(category === 'lifecycle' && channel === 'sms'),
      })),
  ),
});

describe('notification choices', () => {
  it('reads every box the form showed, ticked or not, and drops anything else', () => {
    const form = new FormData();
    form.append('shown', 'transactional:email');
    form.append('shown', 'lifecycle:sms');
    form.append('shown', 'security:email');
    form.append('shown', 'lifecycle:pigeon');
    form.append('transactional:email', 'on');
    expect(preferencesFrom(form)).toEqual([
      { category: 'transactional', channel: 'email', enabled: true },
      { category: 'lifecycle', channel: 'sms', enabled: false },
    ]);
  });

  it('says the quiet hours from Comms, with the zone in words', () => {
    expect(quietHoursText({ start: '21:00', end: '08:00', timeZone: 'Asia/Kolkata' }, 'en')).toBe(
      '21:00 to 08:00 India Standard Time',
    );
  });

  it('shows the boxes as Comms holds them, and marketing only with consent', () => {
    const without = renderToStaticMarkup(<NotificationsView view={view(false)} />);
    expect(without).toContain('aria-label="Reminders and rewards by SMS"');
    expect(without).not.toContain('value="marketing:email"');
    expect(without).toContain('href="/account/privacy"');
    expect(without).toContain('wait until 08:00');

    const given = renderToStaticMarkup(<NotificationsView view={view(true)} />);
    expect(given).toContain('value="marketing:email"');
    expect(given).not.toContain('href="/account/privacy"');
  });
});

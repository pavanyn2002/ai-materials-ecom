// Notification choices (notification-preferences.md §7): the form read back, the quiet hours in
// words from Comms, and offers and news waiting for the person's agreement.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NotificationsForm } from '../src/components/notifications-form';
import { preferencesFrom, quietHoursText } from '../src/lib/notifications';

const CHANNELS = ['email', 'sms', 'whatsapp', 'push'] as const;
const view = (marketingConsent: boolean) => ({
  marketingConsent,
  quietHours: { start: '21:00', end: '08:00', timeZone: 'Asia/Kolkata' },
  preferences: (['security', 'transactional', 'lifecycle', 'marketing'] as const).flatMap(
    (category) =>
      CHANNELS.map((channel) => ({ category, channel, enabled: category !== 'marketing' })),
  ),
});
const noop = async () => undefined;

describe('notification choices', () => {
  it('reads every box the form showed, ticked or not, and drops anything else', () => {
    const form = new FormData();
    for (const name of ['lifecycle:whatsapp', 'marketing:email', 'security:sms', 'x:email']) {
      form.append('shown', name);
    }
    form.append('marketing:email', 'on');
    expect(preferencesFrom(form)).toEqual([
      { category: 'lifecycle', channel: 'whatsapp', enabled: false },
      { category: 'marketing', channel: 'email', enabled: true },
    ]);
  });

  it('says the quiet hours from Comms, with the zone in words', () => {
    expect(quietHoursText(view(false).quietHours)).toBe('21:00 to 08:00 India Standard Time');
  });

  it('locks offers and news until the person agrees, and offers the way to agree', () => {
    const without = renderToStaticMarkup(
      <NotificationsForm view={view(false)} save={noop} agree={noop} />,
    );
    expect(without).toContain('value="lifecycle:sms"');
    expect(without).not.toContain('value="marketing:sms"');
    expect(without).toContain('Send me offers and news');
    expect(without).toContain('wait until 08:00');

    const given = renderToStaticMarkup(
      <NotificationsForm view={view(true)} save={noop} agree={noop} />,
    );
    expect(given).toContain('value="marketing:sms"');
    expect(given).not.toContain('Send me offers and news');
  });

  it('does not offer agreeing again while the agreement is on its way to Comms', () => {
    const agreed = renderToStaticMarkup(
      <NotificationsForm view={view(false)} save={noop} agree={noop} agreed />,
    );
    expect(agreed).not.toContain('Send me offers and news');
    expect(agreed).not.toContain('value="marketing:sms"');
  });
});

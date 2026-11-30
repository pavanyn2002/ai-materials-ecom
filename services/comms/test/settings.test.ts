// Communications' settings on core-api's register (configuration.md S3): staff lists win over the
// deployment's own when set, and the shipped values are the constants they replaced (C10).
import { describe, expect, it } from 'vitest';
import {
  COMMS_SETTING_DEFAULTS,
  confirmedRetention,
  shippedCommsSettings,
  staffLists,
} from '../src/settings';

describe('comms settings', () => {
  it('takes a staff list from the register, else the deployment’s own', async () => {
    const env = { finance: ['fin@brand.example'], support: ['help@brand.example'] };
    const register = {
      number: async () => 0,
      confirmedNumber: async () => null,
      list: async <T>(key: string) =>
        (key === 'comms.lists.finance' ? ['books@brand.example'] : []) as T[],
    };
    expect(await staffLists(register, env)).toEqual({
      finance: ['books@brand.example'],
      support: ['help@brand.example'],
    });
    expect(await staffLists(shippedCommsSettings, env)).toEqual(env);
  });

  it('keeps a confirmed retention within the shared bounds, and passes on none', async () => {
    const reading = (days: number | null) => ({
      ...shippedCommsSettings,
      confirmedNumber: async () => days,
    });
    expect(await confirmedRetention(reading(10), 'privacy.retention.inbox_days')).toBe(366);
    expect(await confirmedRetention(reading(10), 'privacy.retention.message_payloads_days')).toBe(
      30,
    );
    expect(
      await confirmedRetention(reading(9_000), 'privacy.retention.message_payloads_days'),
    ).toBe(365);
    expect(await confirmedRetention(reading(null), 'privacy.retention.inbox_days')).toBeNull();
  });

  it('ships the old constants', () => {
    expect(COMMS_SETTING_DEFAULTS).toEqual({
      'comms.lists.finance': [],
      'comms.lists.support': [],
      'comms.lists.presales': [],
      'comms.phone.channel_order': ['sms', 'whatsapp'],
      'comms.inbox.shown_days': 180,
      // TC-05 (messaging-consent.md §4).
      'comms.consent.notice_version': 'channels-2026-11',
      'comms.consent.phone_own_opt_in': false,
      'comms.consent.stop_words': ['STOP', 'UNSUBSCRIBE'],
      'comms.consent.start_words': ['START'],
      'privacy.retention.message_payloads_days': 90,
      'privacy.retention.inbox_days': 366,
    });
  });
});

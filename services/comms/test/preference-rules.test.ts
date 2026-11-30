// Pure rules of notification preferences and quiet hours (notification-preferences.md §3, §5).
import { describe, expect, it } from 'vitest';
import { applyChanges, CATEGORIES, CHANNELS, defaultMatrix } from '../src/preferences';
import { NOTIFICATION_DEFAULTS, quietUntil, releaseAt } from '../src/quiet-hours';

/** An IST wall-clock time on 13 October 2026 as an instant (IST is UTC+05:30). */
const ist = (hhmmss: string, day = 13) => new Date(`2026-10-${day}T${hhmmss}+05:30`);

describe('quiet hours', () => {
  it('names its defaults in one place', () => {
    expect(NOTIFICATION_DEFAULTS).toMatchObject({
      quietStart: '21:00',
      quietEnd: '08:00',
      timeZone: 'Asia/Kolkata',
      quietCategories: ['lifecycle', 'marketing'],
    });
  });

  it('holds lifecycle and marketing from 21:00 until 08:00 IST, across midnight', () => {
    const morning = ist('08:00:00', 14);
    expect(quietUntil(ist('20:59:59'), 'lifecycle')).toBeNull();
    expect(quietUntil(ist('21:00:00'), 'lifecycle')).toEqual(morning);
    expect(quietUntil(ist('22:00:30'), 'marketing')).toEqual(morning);
    expect(quietUntil(ist('23:59:59'), 'lifecycle')).toEqual(morning);
    expect(quietUntil(ist('00:00:00', 14), 'lifecycle')).toEqual(morning);
    expect(quietUntil(ist('07:59:59', 14), 'lifecycle')).toEqual(morning);
    expect(quietUntil(ist('08:00:00', 14), 'lifecycle')).toBeNull();
  });

  it('reads the clock in IST, not UTC: 16:00 UTC is 21:30 IST', () => {
    expect(quietUntil(new Date('2026-10-13T16:00:00Z'), 'lifecycle')).toEqual(
      new Date('2026-10-14T02:30:00Z'),
    );
    // 02:00 UTC is 07:30 IST: still quiet; 03:00 UTC is 08:30 IST: not.
    expect(quietUntil(new Date('2026-10-14T02:00:00Z'), 'lifecycle')).toEqual(
      new Date('2026-10-14T02:30:00Z'),
    );
    expect(quietUntil(new Date('2026-10-14T03:00:00Z'), 'lifecycle')).toBeNull();
  });

  it('never holds security or transactional messages', () => {
    expect(quietUntil(ist('23:00:00'), 'security')).toBeNull();
    expect(quietUntil(ist('23:00:00'), 'transactional')).toBeNull();
  });

  it('takes a window that does not wrap, and an empty one', () => {
    const lunch = { ...NOTIFICATION_DEFAULTS, quietStart: '13:00', quietEnd: '14:00' };
    expect(quietUntil(ist('12:59:00'), 'lifecycle', lunch)).toBeNull();
    expect(quietUntil(ist('13:30:00'), 'lifecycle', lunch)).toEqual(ist('14:00:00'));
    expect(quietUntil(ist('14:00:00'), 'lifecycle', lunch)).toBeNull();
    const none = { ...NOTIFICATION_DEFAULTS, quietStart: '21:00', quietEnd: '21:00' };
    expect(quietUntil(ist('21:00:00'), 'lifecycle', none)).toBeNull();
  });

  it('spreads held messages over the quarter hour after the end, the same each time', () => {
    const morning = ist('08:00:00', 14);
    const ids = Array.from({ length: 40 }, (_, i) => `dlv_${i}`);
    const at = ids.map((id) => releaseAt(morning, id).getTime() - morning.getTime());
    expect(at.every((ms) => ms >= 0 && ms < 15 * 60_000)).toBe(true);
    expect(new Set(at).size).toBeGreaterThan(20);
    expect(releaseAt(morning, 'dlv_7')).toEqual(releaseAt(morning, 'dlv_7'));
  });
});

describe('what can be turned off', () => {
  const matrix = defaultMatrix();
  const row = (m: typeof matrix, category: string, channel: string) =>
    m.find((p) => p.category === category && p.channel === channel)?.enabled;

  it('starts with security, transactional and lifecycle on and marketing off', () => {
    expect(matrix).toHaveLength(CATEGORIES.length * CHANNELS.length);
    expect(matrix.filter((p) => p.enabled).map((p) => p.category)).not.toContain('marketing');
    expect(matrix.filter((p) => !p.enabled).every((p) => p.category === 'marketing')).toBe(true);
  });

  it('applies lifecycle changes and leaves the rest alone', () => {
    const next = applyChanges(
      matrix,
      [{ category: 'lifecycle', channel: 'sms', enabled: false }],
      false,
    );
    expect(row(next, 'lifecycle', 'sms')).toBe(false);
    expect(row(next, 'lifecycle', 'email')).toBe(true);
    expect(row(matrix, 'lifecycle', 'sms')).toBe(true);
  });

  it('never switches security off', () => {
    expect(() =>
      applyChanges(matrix, [{ category: 'security', channel: 'email', enabled: false }], true),
    ).toThrow(expect.objectContaining({ code: 'CATEGORY_LOCKED' }));
  });

  it('keeps one channel for transactional messages, checking the whole change at once', () => {
    const allOff = CHANNELS.map((channel) => ({
      category: 'transactional' as const,
      channel,
      enabled: false,
    }));
    expect(() => applyChanges(matrix, allOff, true)).toThrow(
      expect.objectContaining({ code: 'CHANNEL_REQUIRED' }),
    );
    // Moving the one channel kept is fine when it is done in the same change.
    const onlyPush = applyChanges(
      matrix,
      allOff.map((p) => (p.channel === 'push' ? { ...p, enabled: true } : p)),
      true,
    );
    expect(onlyPush.filter((p) => p.category === 'transactional' && p.enabled)).toEqual([
      { category: 'transactional', channel: 'push', enabled: true },
    ]);
  });

  it('turns marketing on only with consent, and off at any time', () => {
    const on = [{ category: 'marketing' as const, channel: 'email' as const, enabled: true }];
    expect(() => applyChanges(matrix, on, false)).toThrow(
      expect.objectContaining({ code: 'CONSENT_MISSING', status: 409 }),
    );
    expect(row(applyChanges(matrix, on, true), 'marketing', 'email')).toBe(true);
    const off = [{ category: 'marketing' as const, channel: 'email' as const, enabled: false }];
    expect(row(applyChanges(matrix, off, false), 'marketing', 'email')).toBe(false);
  });
});

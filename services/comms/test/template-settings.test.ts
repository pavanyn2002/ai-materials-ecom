// `{{settings.<key>}}` in messages (configuration.md §10 S3): Comms fills the public values it last
// read, waits for one it has not, and keeps the last values when core-api cannot answer.
import { MessageContent } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import { inboxTitle } from '../src/in-app';
import { render } from '../src/send';
import {
  createPublicSettingsCache,
  fillSettings,
  messageSettingKeys,
  pinned,
} from '../src/template-settings';

const content = MessageContent.parse({
  category: 'transactional',
  channels: {
    sms: { body: 'Reopen within {{settings.support.tickets.reopen_days}} days, {{name}}.' },
    email: {
      subject: 'Resolved',
      body: '<p>Within {{settings.support.deadlines.grievance.resolve_days}} days.</p>',
    },
  },
});

const fixedClock = (ms: { now: number }) => ({ now: () => new Date(ms.now) });

describe('settings in messages', () => {
  it('lists the keys every channel names', () => {
    expect(messageSettingKeys(content).sort()).toEqual([
      'support.deadlines.grievance.resolve_days',
      'support.tickets.reopen_days',
    ]);
  });

  it('fills the values read, and waits for a key not read yet', () => {
    const values = {
      'support.tickets.reopen_days': 7,
      'support.deadlines.grievance.resolve_days': 30,
      'support.tickets.unused': 1,
    };
    const filled = fillSettings(content, { name: 'Priya' }, () => values);
    if (!filled.ok) throw new Error('not filled');
    expect(render(content, 'sms', filled.variables)).toEqual({
      body: 'Reopen within 7 days, Priya.',
    });
    expect(render(content, 'email', filled.variables).body).toBe('<p>Within 30 days.</p>');
    expect(fillSettings(content, {}, () => ({ 'support.tickets.reopen_days': 7 }))).toEqual({
      ok: false,
      missing: ['support.deadlines.grievance.resolve_days'],
    });
    expect(fillSettings(content, {}, undefined)).toMatchObject({ ok: false });
  });

  it('states the value its sender pinned, even with nothing read from core-api (R2-74)', () => {
    const variables = { name: 'Priya', ...pinned('support.tickets.reopen_days', 10) };
    // Every key pinned: no read needed, and core-api's value never overrides the sender's.
    const both = {
      ...variables,
      settings: {
        support: { tickets: { reopen_days: 10 }, deadlines: { grievance: { resolve_days: 21 } } },
      },
    };
    const filled = fillSettings(content, both, () => ({ 'support.tickets.reopen_days': 7 }));
    if (!filled.ok) throw new Error('not filled');
    expect(render(content, 'sms', filled.variables).body).toBe('Reopen within 10 days, Priya.');
    expect(render(content, 'email', filled.variables).body).toBe('<p>Within 21 days.</p>');
    expect(fillSettings(content, both, undefined).ok).toBe(true);
    // One pinned, the other from the values read; neither: it waits.
    const mixed = fillSettings(content, variables, () => ({
      'support.deadlines.grievance.resolve_days': 30,
    }));
    if (!mixed.ok) throw new Error('not filled');
    expect(render(content, 'email', mixed.variables).body).toBe('<p>Within 30 days.</p>');
    expect(fillSettings(content, variables, undefined)).toEqual({
      ok: false,
      missing: ['support.deadlines.grievance.resolve_days'],
    });
    expect(pinned('support.tickets.reopen_days', undefined)).toEqual({});
  });

  it('leaves a message naming no setting alone', () => {
    const plain = MessageContent.parse({
      category: 'transactional',
      channels: { sms: { body: 'Hi {{name}}' } },
    });
    expect(fillSettings(plain, { name: 'Ravi' }, undefined)).toEqual({
      ok: true,
      variables: { name: 'Ravi' },
    });
  });

  it('reads again after a minute and keeps the last values when core-api fails', async () => {
    const time = { now: 0 };
    let answer: Record<string, unknown> | Error = { 'support.tickets.reopen_days': 7 };
    let reads = 0;
    const cache = createPublicSettingsCache({
      clock: fixedClock(time),
      source: async () => {
        reads += 1;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    await cache.refresh();
    expect(cache.values()).toEqual({ 'support.tickets.reopen_days': 7 });
    expect(reads).toBe(1);
    time.now = 59_000;
    cache.values();
    expect(reads).toBe(1);
    answer = new Error('down');
    time.now = 61_000;
    cache.values();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reads).toBe(2);
    expect(cache.values()).toEqual({ 'support.tickets.reopen_days': 7 });
    answer = { 'support.tickets.reopen_days': 10 };
    time.now = 125_000;
    cache.values();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.values()).toEqual({ 'support.tickets.reopen_days': 10 });
  });
});

describe('the inbox title of a message naming a setting', () => {
  it("renders the email's subject though its body names a setting not read yet", () => {
    expect(inboxTitle(content, { name: 'Priya' })).toBe('Resolved');
    expect(inboxTitle(content, { name: 'Priya' }, () => ({}))).toBe('Resolved');
  });

  it('fills a setting the title line itself names, and fails without its value', () => {
    const phoneOnly = MessageContent.parse({
      category: 'transactional',
      channels: { sms: content.channels.sms },
    });
    const values = () => ({ 'support.tickets.reopen_days': 7 });
    expect(inboxTitle(phoneOnly, { name: 'Priya' }, values)).toBe('Reopen within 7 days, Priya.');
    expect(() => inboxTitle(phoneOnly, { name: 'Priya' })).toThrow();
  });
});

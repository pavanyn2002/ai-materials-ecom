// The personal-data breach register in Ops (docs/design/dpdp-loose-ends.md §8): in the navigation
// for those who may read it, its rows with the next deadline and the overdue flag, the forms read
// into core-api's bodies, the notices still to record and when a breach may close.
import { describe, expect, it } from 'vitest';
import {
  affectedText,
  breachRow,
  closeBlocker,
  dueIn,
  noticesToRecord,
  parseFacts,
  parseNewBreach,
  parseNotice,
  parseStep,
  principalNoticeDraft,
  trailLabel,
  type Breach,
  type BreachRow,
} from '../src/lib/breaches';
import { ERRORS, NOTICES } from '../src/lib/messages';
import { MODULES } from '../src/modules';

const ID = 'pdb_01M4T000000000000000000001';
const NOW = new Date('2026-11-27T06:00:00.000Z');

const row = (over: Partial<BreachRow> = {}): BreachRow => ({
  id: ID,
  title: 'Project pages shown to another customer',
  awareAt: '2026-11-27T00:00:00.000Z',
  startedAt: null,
  containedAt: null,
  categories: ['contact', 'address'],
  principalKinds: ['customers'],
  affectedCount: null,
  status: 'open',
  clocks: [
    { kind: 'board_intimation', dueAt: '2026-11-28T00:00:00.000Z', state: 'due' },
    { kind: 'board_report', dueAt: '2026-11-30T00:00:00.000Z', state: 'due' },
    { kind: 'principals', dueAt: '2026-11-30T00:00:00.000Z', state: 'due' },
  ],
  overdue: false,
  nextDueAt: '2026-11-28T00:00:00.000Z',
  reportExtendedTo: null,
  closedAt: null,
  createdAt: '2026-11-27T00:05:00.000Z',
  ...over,
});

const breach = (over: Partial<BreachRow> = {}): Breach => ({
  ...row(over),
  summary: 'A cache served one customer’s project page to another.',
  extensionReference: null,
  closedBy: null,
  closeNote: null,
  createdBy: 'usr_01M4T000000000000000000OPS',
});

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const one of Array.isArray(v) ? v : [v]) data.append(k, one);
  }
  return data;
};

describe('the breach register', () => {
  it('is in the navigation for those who may read it', () => {
    expect(MODULES.find((m) => m.key === 'breaches')).toMatchObject({
      href: '/breaches',
      section: 'Work',
      permission: 'privacy:breaches:read',
    });
  });

  it('shows whose data, the next deadline and how many notices are recorded', () => {
    expect(breachRow(row(), NOW)).toMatchObject({
      title: 'Project pages shown to another customer',
      affected: 'Customers; not counted yet',
      flag: null,
      notices: '0 of 3',
    });
    expect(breachRow(row(), NOW).next).toContain('(in 18 h)');
    const late = row({
      overdue: true,
      clocks: [
        { kind: 'board_intimation', dueAt: '2026-11-27T01:00:00.000Z', state: 'overdue' },
        { kind: 'board_report', dueAt: '2026-11-30T00:00:00.000Z', state: 'due' },
        { kind: 'principals', dueAt: '2026-11-30T00:00:00.000Z', state: 'sent' },
      ],
    });
    expect(breachRow(late, NOW)).toMatchObject({
      flag: { label: 'Overdue', tone: 'danger' },
      notices: '1 of 3',
    });
    expect(affectedText({ principalKinds: ['customers', 'vendors'], affectedCount: 42 })).toBe(
      'Customers, Vendors; 42',
    );
    expect(dueIn('2026-11-27T04:30:00.000Z', NOW)).toBe('1.5 h late');
    expect(trailLabel('breaches.clock.overdue')).toBe('Notice overdue');
    expect(trailLabel('other.thing')).toBe('other.thing');
  });

  it('closes only once contained and every notice is recorded', () => {
    expect(closeBlocker(breach())).toContain('contained');
    const contained = breach({ containedAt: '2026-11-27T02:00:00.000Z' });
    expect(closeBlocker(contained)).toContain('every notice');
    expect(noticesToRecord(contained)).toEqual(['board_intimation', 'board_report', 'principals']);
    const done = breach({
      containedAt: '2026-11-27T02:00:00.000Z',
      clocks: row().clocks.map((c) => ({
        ...c,
        state: c.kind === 'principals' ? 'not_owed' : 'sent',
      })),
    });
    expect(noticesToRecord(done)).toEqual([]);
    expect(closeBlocker(done)).toBeNull();
    expect(NOTICES.breach_closed).toBeTruthy();
  });
});

describe('the forms', () => {
  const good = {
    title: 'Project pages shown to another customer',
    summary: 'A cache served one customer’s project page to another.',
    awareAt: '2026-11-27T10:30',
    startedAt: '',
    containedAt: '2026-11-27T11:00',
    categories: ['contact', 'address', 'contact', 'bogus'],
    principalKinds: ['customers'],
    affectedCount: '12',
  };

  it('reads a new breach, its times as instants in India time, kinds once each', () => {
    expect(parseNewBreach(form(good))).toEqual({
      ok: true,
      value: {
        title: good.title,
        summary: good.summary,
        awareAt: '2026-11-27T05:00:00.000Z',
        containedAt: '2026-11-27T05:30:00.000Z',
        categories: ['contact', 'address'],
        principalKinds: ['customers'],
        affectedCount: 12,
      },
    });
  });

  it('names the first problem with a message staff can read', () => {
    const problems = [
      { title: 'x' },
      { summary: 'short' },
      { awareAt: 'yesterday' },
      { containedAt: 'later' },
      { categories: [] },
      { principalKinds: ['nobody'] },
      { affectedCount: '-3' },
    ].map((over) => {
      const parsed = parseNewBreach(form({ ...good, ...over }));
      return parsed.ok ? null : parsed.error;
    });
    expect(problems).toEqual([
      'breach_title',
      'breach_summary',
      'breach_aware',
      'breach_times',
      'breach_categories',
      'breach_principals',
      'breach_count',
    ]);
    for (const code of problems) expect(ERRORS[code!]).toBeTruthy();
  });

  it('reads the facts, a step and a notice', () => {
    expect(parseFacts(form({ containedAt: '', affectedCount: '7' }))).toEqual({
      ok: true,
      value: { affectedCount: 7 },
    });
    expect(parseFacts(form({ containedAt: '', affectedCount: '' }))).toEqual({
      ok: false,
      error: 'breach_facts',
    });
    expect(
      parseStep(form({ kind: 'contain', takenAt: '2026-11-27T11:00', note: 'Cache purged.' })),
    ).toEqual({
      ok: true,
      value: { kind: 'contain', takenAt: '2026-11-27T05:30:00.000Z', note: 'Cache purged.' },
    });
    const notice = {
      kind: 'principals',
      outcome: 'sent',
      sentAt: '2026-11-27T12:00',
      channel: 'Email and in-app',
      reference: '',
      recipients: '12',
      body: principalNoticeDraft('Acme'),
    };
    const parsed = parseNotice(form(notice));
    expect(parsed).toMatchObject({
      ok: true,
      value: { kind: 'principals', outcome: 'sent', channel: 'Email and in-app', recipients: 12 },
    });
    expect(parsed.ok && parsed.value.body).toContain('About your Acme account');
    // Sent needs how it went; not owed does not.
    expect(parseNotice(form({ ...notice, channel: '' }))).toEqual({
      ok: false,
      error: 'breach_notice_channel',
    });
    expect(
      parseNotice(
        form({
          ...notice,
          kind: 'board_intimation',
          outcome: 'not_owed',
          channel: '',
          body: 'Counsel: no personal data left the platform.',
        }),
      ),
    ).toMatchObject({ ok: true, value: { kind: 'board_intimation', outcome: 'not_owed' } });
    // People told are kept for the notice to people only.
    const board = parseNotice(form({ ...notice, kind: 'board_report' }));
    expect(board.ok && 'recipients' in board.value).toBe(false);
  });
});

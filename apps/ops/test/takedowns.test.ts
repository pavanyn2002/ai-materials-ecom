// Takedown orders in Ops (docs/design/intermediary-takedowns.md §8): the queue in the navigation
// for those who may read it, its rows with the deadline and the overdue flag, the content typed as
// ids, the new-order form read into core-api's body, and which replies the order allows.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  dueIn,
  parseNewTakedown,
  parseTargets,
  replyOutcomes,
  takedownRow,
  targetKindOf,
  trailLabel,
  type TakedownQueueRow,
  type TakedownTarget,
} from '../src/lib/takedowns';
import { MODULES } from '../src/modules';

const ULID = '01M4T000000000000000000001';
const NOW = new Date('2026-11-27T06:00:00.000Z');

const row = (over: Partial<TakedownQueueRow> = {}): TakedownQueueRow => ({
  id: `tdo_${ULID}`,
  kind: 'court_order',
  source: 'High Court of Karnataka',
  reference: 'WP 1234/2026',
  receivedAt: '2026-11-26T06:00:00.000Z',
  dueAt: '2026-11-27T18:00:00.000Z',
  status: 'open',
  overdue: false,
  breachedAt: null,
  actionedAt: null,
  outcome: null,
  repliedAt: null,
  createdAt: '2026-11-26T06:05:00.000Z',
  targetCount: 3,
  pendingCount: 2,
  ...over,
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the takedown queue', () => {
  it('is in the navigation for those who may read it', () => {
    expect(MODULES.find((m) => m.key === 'takedowns')).toMatchObject({
      href: '/takedowns',
      section: 'Work',
      permission: 'takedowns:read',
    });
  });

  it('shows the kind, where it came from, the deadline and what waits', () => {
    expect(takedownRow(row(), NOW)).toMatchObject({
      kind: 'Court order',
      source: 'High Court of Karnataka · WP 1234/2026',
      statusLabel: 'Content waiting',
      tone: 'warning',
      flag: null,
      waiting: '2 of 3',
    });
    expect(takedownRow(row(), NOW).due).toContain('(in 12 h)');
    expect(takedownRow(row({ overdue: true }), NOW).flag).toEqual({
      label: 'Overdue',
      tone: 'danger',
    });
    expect(
      takedownRow(
        row({ status: 'closed', outcome: 'complied', breachedAt: '2026-11-27T18:00:00.000Z' }),
        NOW,
      ),
    ).toMatchObject({ statusLabel: 'Closed: Complied', flag: { label: 'Was late' } });
    expect(dueIn('2026-11-27T04:30:00.000Z', NOW)).toBe('1.5 h late');
  });

  it('names each step of the trail in words', () => {
    expect(trailLabel('takedowns.order.breached')).toBe('Deadline missed');
    expect(trailLabel('something.else')).toBe('something.else');
  });
});

describe('content typed as ids', () => {
  it('reads the kind from the prefix, with how the order names it', () => {
    expect(targetKindOf(`prj_${ULID}`)).toBe('gallery');
    expect(targetKindOf(`usr_${ULID}`)).toBe(null);
    expect(
      parseTargets(`rev_${ULID} https://example.test/pros/x#reviews\n\n cmg_${ULID}\n`),
    ).toEqual({
      ok: true,
      value: [
        { kind: 'review', ref: `rev_${ULID}`, locator: 'https://example.test/pros/x#reviews' },
        { kind: 'message', ref: `cmg_${ULID}` },
      ],
    });
  });

  it('refuses nothing, a stranger id, the same id twice or more than 25', () => {
    expect(parseTargets('  ')).toEqual({ ok: false, error: 'takedown_targets' });
    expect(parseTargets('a link only')).toEqual({ ok: false, error: 'takedown_targets' });
    expect(parseTargets(`rev_${ULID}\nrev_${ULID}`).ok).toBe(false);
    const many = Array.from(
      { length: 26 },
      (_, i) => `rev_01M4T0000000000000000000${String(i).padStart(2, '0')}`,
    );
    expect(parseTargets(many.join('\n')).ok).toBe(false);
  });
});

describe('the new-order form', () => {
  const good = {
    kind: 'individual_complaint',
    source: 'Individual complaint',
    reference: 'Email of 27 Nov 2026',
    receivedAt: '2026-11-27T10:30',
    requesterName: 'A person',
    requesterContact: 'person@example.test',
    details: '',
    targets: `pfi_${ULID}`,
  };

  it('is read into core-api’s body, the receipt as an instant in India time', () => {
    expect(parseNewTakedown(form(good))).toEqual({
      ok: true,
      value: {
        kind: 'individual_complaint',
        source: 'Individual complaint',
        reference: 'Email of 27 Nov 2026',
        receivedAt: '2026-11-27T05:00:00.000Z',
        requester: { name: 'A person', contact: 'person@example.test' },
        targets: [{ kind: 'portfolio_photo', ref: `pfi_${ULID}` }],
      },
    });
  });

  it('names the first problem with a message staff can read', () => {
    const problems = [
      { kind: 'other' },
      { source: 'x' },
      { receivedAt: 'yesterday' },
      { requesterContact: '' },
      { targets: '' },
    ].map((over) => {
      const parsed = parseNewTakedown(form({ ...good, ...over }));
      return parsed.ok ? null : parsed.error;
    });
    expect(problems).toEqual([
      'takedown_kind',
      'takedown_source',
      'takedown_received',
      'takedown_requester',
      'takedown_targets',
    ]);
    for (const code of problems) expect(ERRORS[code!]).toBeTruthy();
  });
});

describe('the reply', () => {
  const target = (status: TakedownTarget['status']): TakedownTarget => ({
    id: `tdt_${ULID}`,
    kind: 'review',
    ref: `rev_${ULID}`,
    locator: null,
    status,
    actedAt: null,
    actedBy: null,
    hasEvidence: false,
  });

  it('complies with nothing waiting, declines with nothing removed', () => {
    expect(replyOutcomes([target('removed'), target('not_found')])).toEqual({
      complied: true,
      declined: false,
    });
    expect(replyOutcomes([target('pending')])).toEqual({ complied: false, declined: true });
    expect(NOTICES.takedown_replied).toContain('closed');
    expect(ERRORS.TAKEDOWN_PENDING).toBeTruthy();
  });
});

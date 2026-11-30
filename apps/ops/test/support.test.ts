// The Support desk (support.md §3, §4): which deadline applies and how it reads, the desk's rows
// and views, the forms' inputs, and a macro's actions mapped to the desk's steps.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  activeDeadline,
  bodyOf,
  byDeadline,
  deadlineLabel,
  DESK_VIEWS,
  isStatus,
  isTeam,
  issueOf,
  macroSteps,
  macroVariables,
  parseLinks,
  parseLogTicket,
  supportError,
  ticketRow,
  type StaffTicket,
} from '../src/lib/support';

const ULID = '0'.repeat(26);
const ME = `usr_${'1'.repeat(26)}`;
const NOW = new Date('2026-10-16T12:00:00.000Z');
const H = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * H).toISOString();

function ticket(over: Partial<StaffTicket> = {}): StaffTicket {
  return {
    id: `tkt_${ULID}`,
    kind: 'question',
    subject: 'Grout colour',
    status: 'open',
    projectId: null,
    milestoneId: null,
    quickJobId: null,
    orderId: null,
    serviceRequestId: null,
    respondBy: at(12),
    resolveBy: at(60),
    firstResponseAt: null,
    resolution: null,
    resolvedAt: null,
    csatScore: null,
    createdAt: at(-12),
    updatedAt: at(-12),
    channel: 'web',
    externalRef: null,
    customerId: `usr_${ULID}`,
    holdId: null,
    conversationId: null,
    team: 'support',
    assigneeId: null,
    level: 0,
    respondBreachedAt: null,
    resolveBreachedAt: null,
    closedAt: null,
    csatComment: null,
    version: 1,
    ...over,
  };
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the deadline that applies', () => {
  it('is the reply until one is sent, then the resolution; none once resolved', () => {
    expect(activeDeadline(ticket())).toEqual({ which: 'respond', at: at(12) });
    expect(activeDeadline(ticket({ firstResponseAt: at(-1) }))).toEqual({
      which: 'resolve',
      at: at(60),
    });
    expect(activeDeadline(ticket({ status: 'resolved' }))).toBeNull();
    expect(activeDeadline(ticket({ status: 'closed' }))).toBeNull();
  });

  it('reads as a countdown with the queues’ SLA states', () => {
    expect(deadlineLabel(ticket(), NOW)).toEqual({ state: 'on_track', label: 'Reply in 12h' });
    expect(deadlineLabel(ticket({ respondBy: at(3) }), NOW)).toEqual({
      state: 'at_risk',
      label: 'Reply in 3h',
    });
    expect(deadlineLabel(ticket({ respondBy: at(-2) }), NOW)).toEqual({
      state: 'breached',
      label: 'Reply 2h over',
    });
    expect(deadlineLabel(ticket({ firstResponseAt: at(-1), resolveBy: at(72) }), NOW)).toEqual({
      state: 'on_track',
      label: 'Resolve in 3d',
    });
    expect(deadlineLabel(ticket({ status: 'resolved' }), NOW)).toBeNull();
  });
});

describe('the desk', () => {
  const rows = [
    ticketRow(ticket({ id: 'a', respondBy: at(20) }), NOW, ME),
    ticketRow(ticket({ id: 'b', respondBy: at(1), kind: 'grievance', assigneeId: ME }), NOW, ME),
    ticketRow(
      ticket({ id: 'c', status: 'waiting', kind: 'dispute', firstResponseAt: at(-1) }),
      NOW,
      ME,
    ),
    ticketRow(ticket({ id: 'd', status: 'resolved', respondBreachedAt: at(-3) }), NOW, ME),
    ticketRow(ticket({ id: 'e', resolveBreachedAt: at(-1), firstResponseAt: at(-5) }), NOW, ME),
  ].sort(byDeadline);
  const view = (key: string) =>
    rows.filter(DESK_VIEWS.find((v) => v.key === key)!.matches).map((r) => r.id);

  it('orders by the deadline that applies, resolved last', () => {
    expect(rows.map((r) => r.id)).toEqual(['b', 'a', 'c', 'e', 'd']);
    expect(rows.find((r) => r.id === 'b')?.mine).toBe(true);
  });

  it('offers each view', () => {
    expect(view('due')).toEqual(['b', 'a', 'c', 'e']);
    expect(view('breached')).toEqual(['e']);
    expect(view('grievances')).toEqual(['b']);
    expect(view('disputes')).toEqual(['c']);
    expect(view('waiting')).toEqual(['c']);
    expect(view('resolved')).toEqual(['d']);
    expect(view('mine')).toEqual(['b']);
  });
});

describe('the forms', () => {
  it('checks text, teams and statuses as core-api takes them', () => {
    expect(bodyOf('  ok  ')).toBe('ok');
    expect(bodyOf('x')).toBeNull();
    expect(bodyOf(undefined)).toBeNull();
    expect(bodyOf('x'.repeat(4001))).toBeNull();
    expect(issueOf('too short')).toBeNull();
    expect(issueOf('Tiles cracked on day two.')).toBe('Tiles cracked on day two.');
    expect(isTeam('finance')).toBe(true);
    expect(isTeam('support_l2')).toBe(false);
    expect(isStatus('waiting')).toBe(true);
    expect(isStatus('toString')).toBe(false);
  });

  it('reads links by their shapes; a milestone needs its project', () => {
    expect(
      parseLinks(form({ projectId: `prj_${ULID}`, milestoneId: `pms_${ULID}`, holdId: 'hld_1' })),
    ).toEqual({
      ok: true,
      value: { projectId: `prj_${ULID}`, milestoneId: `pms_${ULID}`, holdId: 'hld_1' },
    });
    expect(parseLinks(form({ milestoneId: `pms_${ULID}` }))).toEqual({
      ok: false,
      error: 'support_links',
    });
    expect(parseLinks(form({ orderId: 'mto_bad' }))).toEqual({ ok: false, error: 'support_links' });
    expect(parseLinks(form({ conversationId: 'a b' }))).toEqual({
      ok: false,
      error: 'support_links',
    });
  });

  it('logs a ticket for a customer or an unknown caller', () => {
    const base = { kind: 'complaint', channel: 'phone', subject: 'Late crew', message: 'Called.' };
    expect(parseLogTicket(form({ ...base, customerId: '', quickJobId: `qjb_${ULID}` }))).toEqual({
      ok: true,
      value: { ...base, customerId: null, links: { quickJobId: `qjb_${ULID}` } },
    });
    expect(parseLogTicket(form({ ...base, customerId: ME }))).toEqual({
      ok: true,
      value: { ...base, customerId: ME },
    });
    const error = (over: Record<string, string>) => {
      const parsed = parseLogTicket(form({ ...base, ...over }));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ customerId: 'bob' })).toBe('support_customer');
    expect(error({ subject: 'x' })).toBe('support_subject');
    expect(error({ message: '' })).toBe('support_body');
    expect(error({ kind: 'refund' })).toBe('form');
    expect(error({ channel: 'fax' })).toBe('form');
    // TC-01 (consumer-protection-2026.md CP8): NCH's complaints are grievances with its docket.
    expect(error({ channel: 'nch', kind: 'grievance' })).toBe('support_docket');
    expect(error({ channel: 'nch', kind: 'complaint', externalRef: 'NCH/2026/123' })).toBe(
      'support_nch_kind',
    );
    expect(error({ externalRef: 'NCH/2026/123' })).toBe('support_docket_unexpected');
    expect(
      parseLogTicket(
        form({ ...base, channel: 'nch', kind: 'grievance', externalRef: 'NCH/2026/123' }),
      ),
    ).toEqual({
      ok: true,
      value: {
        ...base,
        channel: 'nch',
        kind: 'grievance',
        customerId: null,
        externalRef: 'NCH/2026/123',
      },
    });
    expect(supportError('NCH_IS_GRIEVANCE')).toBe('support_nch_kind');
    expect(error({ projectId: 'nope' })).toBe('support_links');
  });

  it('puts the ticket’s refusals in its own words', () => {
    expect(supportError('INVALID_TRANSITION')).toBe('ticket_state');
    expect(supportError('MILESTONE_RELEASED')).toBe('dispute_released');
    expect(supportError('JOB_RELEASED')).toBe('dispute_released');
    expect(supportError('NO_CUSTOMER')).toBe('NO_CUSTOMER');
    for (const code of ['ticket_state', 'dispute_released', 'NO_CUSTOMER', 'NOTHING_TO_DISPUTE']) {
      expect(errorText(code)).not.toBe('That did not work; try again.');
    }
    expect(noticeText('ticket_disputed')).toMatch(/frozen/);
  });
});

describe('macros', () => {
  const linked = { holdId: 'hld_9', quickJobId: `qjb_${ULID}` };

  it('fills the reply with the ticket’s reference and no name', () => {
    expect(macroVariables(ticket({ orderId: `mto_${ULID}` }))).toEqual({
      customerName: '',
      orderRef: `mto_${ULID}`,
    });
    expect(macroVariables(ticket()).orderRef).toBe(`tkt_${ULID}`);
  });

  it('maps each action to a prefilled form or the screen that does it', () => {
    const doc = {
      title: 'Refund',
      reply: 'Hi , refunded.',
      actions: [
        { kind: 'escalate', team: 'finance' },
        { kind: 'escalate', team: 'support_l2' },
        { kind: 'close', resolution: 'Refunded in full.' },
        { kind: 'close', resolution: '' },
        { kind: 'refund', reasonCode: 'damaged_in_transit' },
        { kind: 'reschedule' },
        { kind: 'teleport' },
      ],
    };
    expect(macroSteps(doc, linked)).toEqual({
      title: 'Refund',
      reply: 'Hi , refunded.',
      steps: [
        { kind: 'escalate', team: 'finance', label: 'Escalate to Finance' },
        { kind: 'escalate', team: 'support', label: 'Escalate to Support' },
        { kind: 'resolve', resolution: 'Refunded in full.', label: 'Resolve with this' },
        { kind: 'link', href: '/finance/holds/hld_9', label: 'Refund on the hold' },
        { kind: 'link', href: '/queues/quick-jobs', label: 'Reschedule on the dispatch board' },
      ],
    });
    expect(
      macroSteps(
        { ...doc, actions: [{ kind: 'refund' }, { kind: 'reschedule' }] },
        {
          holdId: null,
          quickJobId: null,
        },
      )?.steps.map((s) => (s.kind === 'link' ? s.href : s.kind)),
    ).toEqual([null, null]);
    expect(macroSteps({ title: 'x', reply: 'y' }, linked)?.steps).toEqual([]);
    expect(macroSteps(null, linked)).toBeNull();
    expect(macroSteps({ title: 1, reply: 'y' }, linked)).toBeNull();
  });
});

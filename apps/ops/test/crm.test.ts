// The lead inbox (crm.md §3, §5, §11): stages and their moves, the first-response deadline as
// the inbox shows it, the views, the pipeline, and a lead's facts and timeline in words.
import { describe, expect, it } from 'vitest';
import {
  activityLabel,
  activitySummary,
  actorLabel,
  agentNames,
  campaignOf,
  canBook,
  canReopen,
  countLabel,
  crmError,
  emptyInbox,
  firstContactAt,
  firstResponse,
  followUpDue,
  inboxHref,
  inboxQuery,
  isMove,
  leadTitle,
  newestFirst,
  nextStages,
  optionsOf,
  parseInbox,
  pipelineRows,
  serviceLabel,
  TIMELINES,
  type LeadActivity,
  type StaffLead,
} from '../src/lib/crm';
import { errorText, noticeText } from '../src/lib/messages';

const ME = `usr_${'1'.repeat(26)}`;
const AGENT = `usr_${'2'.repeat(26)}`;
const NOW = new Date('2026-10-18T06:00:00.000Z'); // 11:30 IST
const MIN = 60_000;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MIN).toISOString();

function lead(over: Partial<StaffLead> = {}): StaffLead {
  return {
    id: `led_${'0'.repeat(26)}`,
    status: 'new',
    name: 'Asha Rao',
    phone: '+91 ••••• •0001',
    email: null,
    source: 'web_form',
    channels: ['web_form'],
    serviceCode: 'tiling',
    city: 'Bengaluru',
    pincode: '560038',
    propertyType: null,
    budgetBand: null,
    attribution: null,
    assignedTo: null,
    firstResponseDueAt: at(15),
    firstRespondedAt: null,
    slaBreachedAt: null,
    lostReason: null,
    qualification: null,
    nextFollowUpAt: null,
    userId: null,
    contactConsentAt: null,
    lastActivityAt: null,
    updatedAt: at(0),
    ...over,
  };
}

function activity(over: Partial<LeadActivity> = {}): LeadActivity {
  return {
    id: `act_${'0'.repeat(26)}`,
    kind: 'note',
    channel: null,
    summary: null,
    conversationId: null,
    actor: 'system',
    at: at(0),
    ...over,
  };
}

const names = agentNames([{ userId: AGENT, name: 'Priya' }]);

describe('stages and moves (§3)', () => {
  it('moves forward along the pipeline, never back', () => {
    expect(nextStages('new')).toEqual(['contacted', 'qualified']);
    expect(nextStages('qualified')).toEqual(['consult_booked', 'inspection_booked', 'quoted']);
    expect(nextStages('quoted')).toEqual(['won']);
    expect(nextStages('won')).toEqual([]);
    expect(nextStages('lost')).toEqual([]);
    expect(isMove('contacted', 'new')).toBe(false);
  });

  it('closes any open lead and reopens a lost or junk one', () => {
    expect(isMove('consult_booked', 'lost')).toBe(true);
    expect(isMove('won', 'lost')).toBe(false);
    expect(canReopen('junk')).toBe(true);
    expect(canReopen('won')).toBe(false);
    expect(isMove('lost', 'new')).toBe(true);
  });

  it('books only a qualified lead with its qualification on record (L7)', () => {
    const q = { budgetBand: '3l_7l' as const, services: ['tiling'] };
    expect(canBook(lead({ status: 'qualified', qualification: q }))).toBe(true);
    expect(canBook(lead({ status: 'contacted', qualification: q }))).toBe(false);
    expect(canBook(lead({ status: 'qualified', qualification: null }))).toBe(false);
  });
});

describe('first response (L3, L4)', () => {
  it('counts down on track, then at risk in the last five minutes', () => {
    expect(firstResponse(lead({ firstResponseDueAt: at(12) }), NOW)).toEqual({
      kind: 'due',
      state: 'on_track',
      label: 'Respond in 12 min',
    });
    expect(firstResponse(lead({ firstResponseDueAt: at(5) }), NOW)).toMatchObject({
      state: 'at_risk',
      label: 'Respond in 5 min',
    });
    // Overnight: due 15 minutes after the next opening.
    expect(firstResponse(lead({ firstResponseDueAt: at(22 * 60) }), NOW)).toMatchObject({
      state: 'on_track',
      label: 'Respond in 22h',
    });
  });

  it('breaches at the deadline, and stays breached once recorded', () => {
    expect(firstResponse(lead({ firstResponseDueAt: at(-90) }), NOW)).toEqual({
      kind: 'due',
      state: 'breached',
      label: '2h over',
    });
    expect(firstResponse(lead({ firstResponseDueAt: at(0) }), NOW)).toMatchObject({
      state: 'breached',
      label: '1 min over',
    });
    expect(
      firstResponse(lead({ firstResponseDueAt: at(-3 * 24 * 60), slaBreachedAt: at(-60) }), NOW),
    ).toMatchObject({ state: 'breached', label: '3d over' });
  });

  it('says answered once someone has, and whether it was late', () => {
    expect(firstResponse(lead({ firstRespondedAt: at(-1) }), NOW)).toEqual({
      kind: 'answered',
      at: at(-1),
      late: false,
    });
    expect(
      firstResponse(lead({ firstResponseDueAt: at(-30), firstRespondedAt: at(-1) }), NOW),
    ).toMatchObject({ late: true });
    expect(
      firstResponse(lead({ firstRespondedAt: at(-1), slaBreachedAt: at(-2) }), NOW),
    ).toMatchObject({ late: true });
  });

  it('has nothing due on a closed lead nobody answered', () => {
    expect(firstResponse(lead({ status: 'junk' }), NOW)).toEqual({ kind: 'closed' });
  });

  it('knows when a follow-up has come', () => {
    expect(followUpDue(lead({ nextFollowUpAt: at(-1) }), NOW)).toBe(true);
    expect(followUpDue(lead({ nextFollowUpAt: at(1) }), NOW)).toBe(false);
    expect(followUpDue(lead(), NOW)).toBe(false);
  });
});

describe('the inbox views (§5)', () => {
  it('reads the view and stage from the URL, falling back to all open', () => {
    expect(parseInbox({ view: 'mine', status: 'qualified' })).toEqual({
      view: 'mine',
      status: 'qualified',
    });
    expect(parseInbox({ view: '<x>', status: 'gone' })).toEqual({
      view: 'open',
      status: undefined,
    });
  });

  it('asks core-api for each view, with the stage when chosen', () => {
    expect(inboxQuery({ view: 'open', status: undefined }, ME)).toEqual({});
    expect(inboxQuery({ view: 'mine', status: undefined }, ME)).toEqual({ assignedTo: ME });
    expect(inboxQuery({ view: 'overdue', status: 'new' }, ME)).toEqual({
      overdue: 'true',
      status: 'new',
    });
    expect(inboxQuery({ view: 'follow_up', status: undefined }, ME)).toEqual({
      followUpDue: 'true',
    });
  });

  it('links each view, leaving the default out of the URL', () => {
    expect(inboxHref({ view: 'open' })).toBe('/crm');
    expect(inboxHref({ view: 'overdue', status: 'new' })).toBe('/crm?view=overdue&status=new');
    expect(inboxHref({ status: 'won' })).toBe('/crm?status=won');
    expect(inboxHref({ view: 'mine', cursor: '50' })).toBe('/crm?view=mine&cursor=50');
    expect(parseInbox({ cursor: '50' })).toEqual({ view: 'open', status: undefined, cursor: '50' });
    expect(parseInbox({ cursor: 'x1' })).toEqual({ view: 'open', status: undefined });
    expect(inboxQuery({ view: 'open', status: undefined, cursor: '50' }, ME)).toEqual({
      cursor: '50',
    });
  });

  it('says what an empty view means and where to look', () => {
    expect(emptyInbox({ view: 'open', status: 'won' }).title).toBe('No leads at Won in this view');
    expect(emptyInbox({ view: 'mine', status: undefined }).body).toMatch(/All open/);
    expect(emptyInbox({ view: 'overdue', status: undefined }).title).toMatch(/overdue/);
    expect(emptyInbox({ view: 'follow_up', status: undefined }).title).toBe('No follow-ups due');
    expect(emptyInbox({ view: 'open', status: undefined }).title).toBe('No open leads');
  });

  it('counts a full page as more', () => {
    expect(countLabel(3)).toBe('3');
    expect(countLabel(50)).toBe('50+');
    expect(countLabel(50, false)).toBe('50');
    expect(countLabel(12, true)).toBe('12+');
  });
});

describe('the pipeline (§3)', () => {
  it('lists every open stage in order with its share', () => {
    const { rows, total } = pipelineRows({ new: 3, qualified: 1, won: 9 });
    expect(total).toBe(4);
    expect(rows.map((r) => [r.status, r.count, r.share])).toEqual([
      ['new', 3, 75],
      ['contacted', 0, 0],
      ['qualified', 1, 25],
      ['consult_booked', 0, 0],
      ['inspection_booked', 0, 0],
      ['quoted', 0, 0],
    ]);
    expect(rows[3]!.label).toBe('Consultation booked');
  });

  it('has no shares when nothing is open', () => {
    expect(pipelineRows({}).rows.every((r) => r.share === 0)).toBe(true);
  });
});

describe('a lead in words', () => {
  it('is its name, else the number core-api showed', () => {
    expect(leadTitle(lead())).toBe('Asha Rao');
    expect(leadTitle(lead({ name: null }))).toBe('+91 ••••• •0001');
    expect(serviceLabel('false_ceiling')).toBe('False ceiling');
    expect(serviceLabel(null)).toBeNull();
    expect(optionsOf(TIMELINES)[1]).toEqual({ value: 'within_1m', label: 'Within a month' });
  });

  it('names who acted', () => {
    expect(actorLabel('customer', names)).toBe('Customer');
    expect(actorLabel('system', names)).toBe('System');
    expect(actorLabel(AGENT, names)).toBe('Priya');
    // Never the raw id: a short label where no name is known.
    expect(actorLabel(ME, names)).toBe('Staff · ending 1111');
  });

  it('reads the campaign from the last touch, and the first when it differs', () => {
    const touch = (source: string, medium: string | null, campaign: string | null) => ({
      source,
      medium,
      campaign,
      landingPath: '/',
      at: at(0),
    });
    expect(
      campaignOf({
        first: touch('google', 'organic', null),
        last: touch('meta', 'paid_social', 'diwali-kitchens'),
      }),
    ).toEqual({ last: 'diwali-kitchens (meta / paid_social)', first: 'google / organic' });
    const same = touch('instagram', null, 'reels');
    expect(campaignOf({ first: same, last: same })).toEqual({
      last: 'reels (instagram)',
      first: null,
    });
    expect(campaignOf(null)).toEqual({ last: null, first: null });
    expect(campaignOf({ last: 'junk', first: { medium: 'cpc' } })).toEqual({
      last: null,
      first: null,
    });
  });

  it('takes consent from the first web form, and the first contact from the earliest activity', () => {
    const list = [
      activity({ id: 'a', kind: 'form', channel: 'ad_form', at: at(-60) }),
      activity({ id: 'b', kind: 'form', channel: 'web_form', at: at(-10) }),
      activity({ id: 'c', kind: 'form', channel: 'web_form', at: at(-30) }),
    ];
    expect(firstContactAt(list)).toBe(at(-60));
    expect(firstContactAt([])).toBeNull();
    expect(newestFirst(list).map((a) => a.id)).toEqual(['b', 'c', 'a']);
  });

  it('labels activities, with the channel where it says more', () => {
    expect(activityLabel({ kind: 'form', channel: 'web_form' })).toBe('Web form');
    expect(activityLabel({ kind: 'note', channel: 'walk_in' })).toBe('Walk-in');
    expect(activityLabel({ kind: 'note', channel: null })).toBe('Note');
    expect(activityLabel({ kind: 'inbound_message', channel: 'whatsapp' })).toBe(
      'WhatsApp message received',
    );
    expect(activityLabel({ kind: 'sla_breach', channel: null })).toBe('First response missed');
    expect(activityLabel({ kind: 'something_new', channel: 'pigeon' })).toBe('something_new');
  });
});

describe('activity summaries', () => {
  const say = (kind: string, summary: string | null) => activitySummary({ kind, summary }, names);

  it('puts stages and reasons in words', () => {
    expect(say('status', 'new → contacted')).toBe('New → Contacted');
    expect(say('status', 'qualified → lost: went with a local contractor')).toBe(
      'Qualified → Lost: went with a local contractor',
    );
    expect(say('status', 'odd')).toBe('odd');
  });

  it('names the agent a lead went to', () => {
    expect(say('assignment', AGENT)).toBe('To Priya');
    expect(say('assignment', 'unassigned')).toBe('Unassigned');
  });

  it('shows follow-ups, bookings and misses at India time', () => {
    expect(say('follow_up', '2026-10-20T04:30:00.000Z: after the measurement')).toBe(
      'For 20 Oct 2026, 10:00 am: after the measurement',
    );
    expect(say('follow_up', '2026-10-20T04:30:00.000Z')).toBe('For 20 Oct 2026, 10:00 am');
    expect(say('follow_up', 'cleared')).toBe('Cleared');
    expect(say('booking', 'site_visit at 2026-10-21T05:00:00.000Z')).toBe(
      'Site visit at 21 Oct 2026, 10:30 am',
    );
    expect(say('booking', 'consult at 2026-10-21T05:00:00.000Z')).toMatch(/^Consultation at /);
    expect(say('booking', 'something else')).toBe('something else');
    expect(say('sla_breach', 'No first response by 2026-10-18T03:45:00.000Z')).toBe(
      'No first response by 18 Oct 2026, 9:15 am',
    );
    expect(say('sla_breach', 'Missed')).toBe('Missed');
  });

  it('puts a qualification in words', () => {
    expect(say('qualification', '3l_7l, within_1m, apartment')).toBe(
      '₹3–7 lakh · Within a month · Apartment',
    );
    expect(say('qualification', 'partial')).toBe('partial');
  });

  it('leaves anything else as written, and nothing as nothing', () => {
    expect(say('note', 'Prefers evenings')).toBe('Prefers evenings');
    expect(say('note', null)).toBeNull();
  });
});

describe('refusals and notices', () => {
  it('maps core-api refusals to lead words', () => {
    expect(crmError('INVALID_TRANSITION')).toBe('lead_state');
    expect(crmError('FEATURE_DISABLED')).toBe('booking_unavailable');
    expect(crmError('LEAD_OPEN_ELSEWHERE')).toBe('LEAD_OPEN_ELSEWHERE');
    expect(errorText('lead_state')).toMatch(/not possible from the lead’s stage/);
    expect(errorText('LEAD_OPEN_ELSEWHERE')).toMatch(/another open lead/);
    expect(errorText('QUALIFICATION_REQUIRED')).toMatch(/qualification first/);
    expect(noticeText('lead_logged')).toMatch(/one lead per number/);
    expect(noticeText('lead_call_logged')).toMatch(/first response/);
  });
});

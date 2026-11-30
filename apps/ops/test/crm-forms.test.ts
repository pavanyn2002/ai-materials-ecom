// The lead inbox's forms (crm.md §5, §11): each checked as core-api takes it, with the code of
// what is wrong otherwise.
import { describe, expect, it } from 'vitest';
import {
  istLocal,
  listOf,
  moveNotice,
  parseActivity,
  parseAgent,
  parseAssignee,
  parseBooking,
  parseFollowUp,
  parseMove,
  parseNewLead,
  parseQualification,
  parseSnippet,
} from '../src/lib/crm-forms';
import { errorText, noticeText } from '../src/lib/messages';

const USER = `usr_${'1'.repeat(26)}`;
const RSC = `rsc_${'2'.repeat(26)}`;
const ADR = `adr_${'3'.repeat(26)}`;
const NOW = new Date('2026-10-18T06:00:00.000Z'); // 11:30 IST

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe('lists typed with commas', () => {
  it('trims, drops empties and keeps each once', () => {
    expect(listOf(' tiling, painting,,Tiling , ')).toEqual(['tiling', 'painting']);
    expect(listOf('')).toEqual([]);
  });
});

describe('a call, referral or walk-in (§4)', () => {
  it('takes the channel and number, and what else is known', () => {
    expect(
      parseNewLead(
        form({
          channel: 'walk_in',
          phone: ' 98450 00001 ',
          name: 'Asha Rao',
          email: 'asha@example.com',
          serviceCode: 'tiling',
          city: 'Bengaluru',
          pincode: '560038',
          message: 'Kitchen floor',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        channel: 'walk_in',
        phone: '98450 00001',
        name: 'Asha Rao',
        email: 'asha@example.com',
        serviceCode: 'tiling',
        city: 'Bengaluru',
        pincode: '560038',
        message: 'Kitchen floor',
      },
    });
    expect(parseNewLead(form({ channel: 'call', phone: '+919845000001' }))).toEqual({
      ok: true,
      value: { channel: 'call', phone: '+919845000001' },
    });
  });

  it('names what is wrong', () => {
    const base = { channel: 'referral', phone: '9845000001' };
    const error = (over: Record<string, string>) => {
      const parsed = parseNewLead(form({ ...base, ...over }));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ channel: 'web_form' })).toBe('lead_channel');
    expect(error({ phone: '123' })).toBe('lead_phone');
    expect(error({ name: 'A' })).toBe('lead_name');
    expect(error({ email: 'not-an-email' })).toBe('lead_email');
    expect(error({ serviceCode: 'Tiling!' })).toBe('lead_service');
    expect(error({ city: 'B' })).toBe('lead_city');
    expect(error({ pincode: '060038' })).toBe('lead_pincode');
    expect(error({ message: 'x'.repeat(2001) })).toBe('lead_message');
    for (const code of ['lead_channel', 'lead_phone', 'lead_pincode']) {
      expect(errorText(code)).not.toBe('That did not work; try again.');
    }
  });
});

describe('moves (§3, L5)', () => {
  it('moves on from the stage the page showed', () => {
    expect(parseMove(form({ from: 'new', status: 'contacted' }))).toEqual({
      ok: true,
      value: { status: 'contacted' },
    });
    expect(parseMove(form({ from: 'won', status: 'quoted' }))).toEqual({
      ok: false,
      error: 'lead_status',
    });
    expect(parseMove(form({ from: 'nope', status: 'new' }))).toMatchObject({ ok: false });
  });

  it('closes with a reason, and reopens', () => {
    expect(
      parseMove(form({ from: 'qualified', status: 'lost', reason: ' Went elsewhere ' })),
    ).toEqual({ ok: true, value: { status: 'lost', reason: 'Went elsewhere' } });
    expect(parseMove(form({ from: 'qualified', status: 'junk', reason: 'no' }))).toEqual({
      ok: false,
      error: 'lead_reason',
    });
    expect(parseMove(form({ from: 'junk', status: 'new' }))).toEqual({
      ok: true,
      value: { status: 'new' },
    });
  });

  it('says what each move did', () => {
    expect(moveNotice('new')).toBe('lead_reopened');
    expect(moveNotice('lost')).toBe('lead_closed');
    expect(moveNotice('qualified')).toBe('lead_moved');
    expect(noticeText(moveNotice('junk'))).toMatch(/Reopen it/);
  });
});

describe('assigning, and calls and notes', () => {
  it('assigns an agent or nobody', () => {
    expect(parseAssignee(form({ agent: USER }))).toEqual({ ok: true, value: { agent: USER } });
    expect(parseAssignee(form({ agent: '' }))).toEqual({ ok: true, value: { agent: null } });
    expect(parseAssignee(form({ agent: 'me' }))).toEqual({ ok: false, error: 'lead_agent' });
  });

  it('logs a call or a note of 2 to 4,000 characters', () => {
    expect(parseActivity(form({ kind: 'note', summary: ' Prefers evenings ' }))).toEqual({
      ok: true,
      value: { kind: 'note', summary: 'Prefers evenings' },
    });
    expect(parseActivity(form({ kind: 'reply', summary: 'Hello' }))).toMatchObject({ ok: false });
    expect(parseActivity(form({ kind: 'call', summary: 'x' }))).toEqual({
      ok: false,
      error: 'lead_activity',
    });
  });
});

describe('qualification (L7)', () => {
  const good = {
    budgetBand: '3l_7l',
    timeline: 'within_1m',
    propertyType: 'apartment',
    services: 'Tiling, painting, tiling',
    brief: 'Kitchen and two bathrooms in a 2BHK.',
  };

  it('takes the bands, the services as codes, and the brief', () => {
    expect(parseQualification(form(good))).toEqual({
      ok: true,
      value: { ...good, services: ['tiling', 'painting'] },
    });
  });

  it('refuses a missing band, a bad code, no services or a short brief', () => {
    for (const over of [
      { budgetBand: 'lots' },
      { timeline: '' },
      { propertyType: 'boat' },
      { services: 'tiling, wall art!' },
      { services: ' , ' },
      { services: Array.from({ length: 21 }, (_, i) => `s${i}x`).join(',') },
      { brief: 'short' },
    ]) {
      expect(parseQualification(form({ ...good, ...over }))).toEqual({
        ok: false,
        error: 'lead_qualification',
      });
    }
  });
});

describe('follow-ups (§11)', () => {
  it('takes a time typed in India, after now and within 90 days', () => {
    expect(parseFollowUp(form({ at: '2026-10-20T10:00', note: ' Call back ' }), NOW)).toEqual({
      ok: true,
      value: { at: '2026-10-20T04:30:00.000Z', note: 'Call back' },
    });
    expect(parseFollowUp(form({ at: '2026-10-20T10:00' }), NOW)).toEqual({
      ok: true,
      value: { at: '2026-10-20T04:30:00.000Z' },
    });
  });

  it('refuses the past, more than 90 days on, a non-time and a long note', () => {
    for (const value of ['2026-10-18T11:00', '2027-02-01T10:00', 'tomorrow']) {
      expect(parseFollowUp(form({ at: value }), NOW)).toEqual({
        ok: false,
        error: 'lead_follow_up',
      });
    }
    expect(parseFollowUp(form({ at: '2026-10-20T10:00', note: 'x'.repeat(501) }), NOW)).toEqual({
      ok: false,
      error: 'lead_follow_up_note',
    });
  });

  it('fills a datetime-local with India time', () => {
    expect(istLocal('2026-10-20T04:30:00.000Z')).toBe('2026-10-20T10:00');
    expect(istLocal(NOW)).toBe('2026-10-18T11:30');
  });
});

describe('bookings (§11)', () => {
  const consult = { type: 'consult', userId: USER, startsAt: '2026-10-21T11:00' };

  it('books a consultation for the customer, with a calendar if named', () => {
    expect(parseBooking(form(consult), NOW)).toEqual({
      ok: true,
      value: { type: 'consult', userId: USER, startsAt: '2026-10-21T05:30:00.000Z' },
    });
    expect(parseBooking(form({ ...consult, resourceId: RSC }), NOW)).toMatchObject({
      ok: true,
      value: { resourceId: RSC },
    });
  });

  it('books a site visit only with its calendar and the site', () => {
    const visit = { ...consult, type: 'site_visit' };
    expect(parseBooking(form({ ...visit, resourceId: RSC, locationRef: ADR }), NOW)).toEqual({
      ok: true,
      value: {
        type: 'site_visit',
        userId: USER,
        startsAt: '2026-10-21T05:30:00.000Z',
        resourceId: RSC,
        locationRef: ADR,
      },
    });
    expect(parseBooking(form({ ...visit, resourceId: RSC }), NOW)).toEqual({
      ok: false,
      error: 'lead_booking_site',
    });
  });

  it('names what is wrong', () => {
    const error = (over: Record<string, string>) => {
      const parsed = parseBooking(form({ ...consult, ...over }), NOW);
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ type: 'quick_job' })).toBe('lead_booking');
    expect(error({ userId: 'usr_short' })).toBe('lead_booking_customer');
    expect(error({ startsAt: '2026-10-18T09:00' })).toBe('lead_booking_time');
    expect(error({ startsAt: '' })).toBe('lead_booking_time');
    expect(error({ resourceId: 'calendar' })).toBe('lead_booking_site');
    expect(error({ locationRef: 'home' })).toBe('lead_booking_site');
  });
});

describe('agents and snippets (§11)', () => {
  it('takes an agent with the cities covered, each once', () => {
    expect(
      parseAgent(
        form({
          userId: USER,
          name: ' Priya ',
          cities: 'Bengaluru, Mysuru, bengaluru',
          active: 'on',
        }),
      ),
    ).toEqual({
      ok: true,
      value: { userId: USER, name: 'Priya', active: true, cities: ['Bengaluru', 'Mysuru'] },
    });
    expect(parseAgent(form({ userId: USER, name: 'Priya', cities: '' }))).toEqual({
      ok: true,
      value: { userId: USER, name: 'Priya', active: false, cities: [] },
    });
  });

  it('refuses an agent without a staff id, a name, or with bad cities', () => {
    for (const over of [
      { userId: 'priya' },
      { name: 'P' },
      { cities: 'B' },
      { cities: Array.from({ length: 21 }, (_, i) => `City ${i}`).join(',') },
    ]) {
      expect(parseAgent(form({ userId: USER, name: 'Priya', cities: '', ...over }))).toEqual({
        ok: false,
        error: 'agent_form',
      });
    }
  });

  it('takes a script or quick reply, for one service or all', () => {
    expect(
      parseSnippet(
        form({ kind: 'quick_reply', title: 'Thanks', body: 'Thanks, we will call.', active: 'on' }),
      ),
    ).toEqual({
      ok: true,
      value: {
        kind: 'quick_reply',
        title: 'Thanks',
        body: 'Thanks, we will call.',
        serviceCode: null,
        active: true,
      },
    });
    expect(
      parseSnippet(
        form({ kind: 'script', title: 'Opening', body: 'Ask about', serviceCode: 'tiling' }),
      ),
    ).toMatchObject({ ok: true, value: { serviceCode: 'tiling', active: false } });
  });

  it('refuses a snippet with a bad kind, title, text or service', () => {
    const good = { kind: 'script', title: 'Opening', body: 'Ask about the rooms.' };
    const bad: Record<string, string>[] = [
      { kind: 'sms' },
      { title: 'O' },
      { body: '' },
      { serviceCode: 'All!' },
    ];
    for (const over of bad) {
      expect(parseSnippet(form({ ...good, ...over }))).toEqual({
        ok: false,
        error: 'snippet_form',
      });
    }
  });
});

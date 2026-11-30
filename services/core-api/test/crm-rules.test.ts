// CRM rules without a database (docs/design/crm.md L3, L5, L8): business-hours deadlines, the
// pipeline, the stages project events move a lead to, agent choice and masking.
import { describe, expect, it } from 'vitest';
import {
  addBusinessMinutes,
  chooseAgent,
  LEAD,
  maskPhone,
  stageFromProject,
} from '../src/modules/crm';

/** An instant at an IST wall-clock time on 14 October 2026 (or a later day). */
const ist = (hhmm: string, day = 14) => new Date(`2026-10-${day}T${hhmm}:00+05:30`);

describe('first-response deadlines (L3)', () => {
  it('add 15 minutes inside business hours', () => {
    expect(addBusinessMinutes(ist('10:00'), 15)).toEqual(ist('10:15'));
    expect(addBusinessMinutes(new Date(ist('10:00').getTime() + 30_000), 15)).toEqual(
      new Date(ist('10:15').getTime() + 30_000),
    );
    expect(addBusinessMinutes(ist('20:45'), 15)).toEqual(ist('21:00'));
  });

  it('carry over the night, and start the clock at opening for leads after hours', () => {
    expect(addBusinessMinutes(ist('20:55'), 15)).toEqual(ist('09:10', 15));
    expect(addBusinessMinutes(ist('02:00'), 15)).toEqual(ist('09:15'));
    expect(addBusinessMinutes(ist('21:30'), 15)).toEqual(ist('09:15', 15));
    expect(addBusinessMinutes(ist('09:00'), 12 * 60 + 15)).toEqual(ist('09:15', 15));
  });

  it('refuse hours that never open', () => {
    expect(() => addBusinessMinutes(ist('10:00'), 15, { open: 600, close: 600 })).toThrow(
      /never open/,
    );
  });
});

describe('the pipeline (L5)', () => {
  it('moves forward, closes from any open stage, and reopens only lost or junk leads', () => {
    expect(LEAD.can('new', 'contacted')).toBe(true);
    expect(LEAD.can('quoted', 'won')).toBe(true);
    expect(LEAD.can('consult_booked', 'lost')).toBe(true);
    expect(LEAD.can('lost', 'new')).toBe(true);
    expect(LEAD.can('won', 'new')).toBe(false);
    expect(LEAD.can('quoted', 'new')).toBe(false);
  });
});

describe('stages from project events (L8)', () => {
  const qualified = { qualified: true, otherLiveProjects: false };
  const unqualified = { qualified: false, otherLiveProjects: false };
  const anotherLive = { qualified: true, otherLiveProjects: true };

  it('move a lead forward, skipping the stages between', () => {
    expect(stageFromProject('qualified', 'inspection_booked', qualified)).toBe('inspection_booked');
    expect(stageFromProject('qualified', 'quoted', qualified)).toBe('quoted');
    expect(stageFromProject('contacted', 'quoted', qualified)).toBe('quoted');
    expect(stageFromProject('qualified', 'won', qualified)).toBe('won');
    expect(stageFromProject('new', 'won', unqualified)).toBe('won');
  });

  it('never move a lead back, nor to where it already is', () => {
    expect(stageFromProject('quoted', 'inspection_booked', qualified)).toBeNull();
    expect(stageFromProject('quoted', 'quoted', qualified)).toBeNull();
    expect(stageFromProject('inspection_booked', 'inspection_booked', qualified)).toBeNull();
  });

  it('never move a closed lead, and close one as lost only once its other projects ended', () => {
    for (const closed of ['won', 'lost', 'junk'] as const) {
      expect(stageFromProject(closed, 'quoted', qualified)).toBeNull();
      expect(stageFromProject(closed, 'lost', qualified)).toBeNull();
    }
    expect(stageFromProject('quoted', 'lost', qualified)).toBe('lost');
    expect(stageFromProject('new', 'lost', unqualified)).toBe('lost');
    expect(stageFromProject('quoted', 'lost', anotherLive)).toBeNull();
  });

  it('keep the qualified stages for a lead with a qualification (L7)', () => {
    expect(stageFromProject('new', 'inspection_booked', unqualified)).toBeNull();
    expect(stageFromProject('contacted', 'quoted', unqualified)).toBeNull();
  });
});

describe('assignment', () => {
  const agents = [
    { userId: 'usr_b', active: true, cities: ['Bengaluru'] },
    { userId: 'usr_a', active: true, cities: [] },
    { userId: 'usr_c', active: false, cities: ['Bengaluru'] },
    { userId: 'usr_d', active: true, cities: ['Pune'] },
  ];

  it('gives the lead to the least-loaded active agent covering its city', () => {
    expect(chooseAgent(agents, new Map(), 'bengaluru')).toBe('usr_a');
    expect(chooseAgent(agents, new Map([['usr_a', 3]]), 'Bengaluru')).toBe('usr_b');
    expect(chooseAgent(agents, new Map([['usr_a', 3]]), null)).toBe('usr_a');
  });

  it('falls back to any active agent, and to nobody when none is active', () => {
    const remote = [{ userId: 'usr_d', active: true, cities: ['Pune'] }];
    expect(chooseAgent(remote, new Map(), 'Bengaluru')).toBe('usr_d');
    expect(
      chooseAgent([{ userId: 'usr_c', active: false, cities: [] }], new Map(), null),
    ).toBeNull();
  });

  it('masks a number to its last four digits', () => {
    expect(maskPhone('+919900000001')).toBe('+91 ••••• •0001');
  });
});

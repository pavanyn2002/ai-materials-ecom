// A lead's handoff to a project in Ops (projects.md §12, TP-14): when a lead may start one, the
// start form checked before sending, the owner's outcome and the refusals in words, and the lead
// a project came from.
import { describe, expect, it } from 'vitest';
import { activityLabel } from '../src/lib/crm';
import {
  canStartProject,
  handoffError,
  leadLink,
  leadServices,
  parseStart,
  STARTED_NOTICE,
} from '../src/lib/lead-handoff';
import { errorText, noticeText } from '../src/lib/messages';

const LEAD = 'led_01M4T000000000000000000LD1';
const CUSTOMER = 'usr_01M4T0000000000000000H5E5S';
const SITE = 'adr_01M4T000000000000000ADDR01';

const qualification = {
  budgetBand: '1l_3l' as const,
  timeline: 'within_1m' as const,
  propertyType: 'apartment' as const,
  services: ['tiling', 'painting'],
  brief: 'Retile the bathroom floor.',
};
const qualified = {
  status: 'qualified' as const,
  serviceCode: 'tiling',
  qualification,
  userId: null,
};

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe('starting a project from a lead', () => {
  it('is offered for an open, qualified lead with a service and no live project', () => {
    expect(canStartProject(qualified, [])).toBe(true);
    expect(canStartProject(qualified, [{ status: 'cancelled' }])).toBe(true);
    expect(canStartProject(qualified, [{ status: 'requested' }])).toBe(false);
    expect(canStartProject({ ...qualified, status: 'new' }, [])).toBe(false);
    expect(canStartProject({ ...qualified, status: 'won' }, [])).toBe(false);
    expect(canStartProject({ ...qualified, qualification: null }, [])).toBe(false);
  });

  it('offers the lead’s services, its own first, once each', () => {
    expect(leadServices(qualified)).toEqual(['tiling', 'painting']);
    expect(leadServices({ serviceCode: null, qualification: null })).toEqual([]);
  });

  it('takes the site, the customer when the lead has no account, and one of its services', () => {
    expect(parseStart(form({ customerId: CUSTOMER, addressId: SITE }), qualified)).toEqual({
      ok: true,
      value: { customerId: CUSTOMER, addressId: SITE },
    });
    expect(
      parseStart(form({ addressId: SITE, serviceCode: 'painting' }), {
        ...qualified,
        userId: CUSTOMER,
      }),
    ).toEqual({ ok: true, value: { addressId: SITE, serviceCode: 'painting' } });
    expect(parseStart(form({ addressId: SITE }), qualified)).toEqual({
      ok: false,
      error: 'handoff_customer',
    });
    expect(parseStart(form({ customerId: CUSTOMER, addressId: 'adr_x' }), qualified)).toEqual({
      ok: false,
      error: 'handoff_site',
    });
    const other = form({ customerId: CUSTOMER, addressId: SITE, serviceCode: 'plumbing' });
    expect(parseStart(other, qualified)).toEqual({ ok: false, error: 'handoff_service' });
  });

  it('says what became of the agent as the owner, and puts the refusals in words', () => {
    expect(noticeText(STARTED_NOTICE.named)).toMatch(/agent as the owner/);
    expect(noticeText(STARTED_NOTICE.not_eligible)).toMatch(/name the project’s owner/);
    expect(noticeText(STARTED_NOTICE.no_agent)).toMatch(/no agent/);
    expect(handoffError('FORBIDDEN')).toBe('handoff_forbidden');
    expect(handoffError('ADDRESS_NOT_FOUND')).toBe('handoff_address');
    expect(handoffError('LEAD_HAS_PROJECT')).toBe('LEAD_HAS_PROJECT');
    expect(errorText('LEAD_HAS_PROJECT')).toMatch(/already has a live project/);
    expect(errorText('CUSTOMER_NOT_LEAD')).toMatch(/lead’s number/);
    expect(errorText('handoff_forbidden')).toMatch(/lead and project access/);
  });
});

describe('a project’s lead', () => {
  it('links to the lead with its stage', () => {
    expect(leadLink({ id: LEAD, status: 'quoted' })).toEqual({
      id: LEAD,
      href: `/crm/${LEAD}`,
      label: 'Quoted',
    });
    expect(leadLink({ id: LEAD, status: null })?.label).toBe('Stage unknown');
    expect(leadLink(null)).toBeNull();
  });

  it('names a project on the lead’s timeline', () => {
    expect(activityLabel({ kind: 'project', channel: null })).toBe('Project');
  });
});

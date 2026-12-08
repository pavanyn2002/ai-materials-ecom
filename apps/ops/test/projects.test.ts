// The projects board (ops-operations.md §3, §5): exception and late-delivery rows, milestones in
// words, and the request's photos at the inspection (storefront-gaps.md §3).
import { describe, expect, it } from 'vitest';
import {
  EXCEPTION_VIEWS,
  exceptionRow,
  invitationsLine,
  lateOrderRow,
  milestoneInFlight,
  MILESTONE_STATUS,
  milestoneStatus,
  requestPhotos,
  serviceName,
  type OpsOrder,
  type ProjectException,
} from '../src/lib/projects';

const NOW = new Date('2026-10-16T06:00:00Z');

const exception: ProjectException = {
  kind: 'milestone_issue',
  since: '2026-10-13T06:00:00Z',
  projectId: `prj_${'1'.repeat(26)}`,
  city: 'Pune',
  serviceCode: 'false_ceiling',
  customerId: `usr_${'2'.repeat(26)}`,
  vendorOrgId: null,
  milestoneId: `pms_${'3'.repeat(26)}`,
  milestoneTitle: 'Framing',
  milestoneStatus: 'issue',
  dueOn: '2026-10-10',
  amountPaise: '15000000',
  issue: 'Cracks in the board',
  invitations: null,
};

describe('projects board', () => {
  it('maps an exception to a row', () => {
    expect(exceptionRow(exception, NOW)).toEqual({
      id: `milestone_issue:pms_${'3'.repeat(26)}`,
      kind: 'milestone_issue',
      kindLabel: 'Issue raised',
      tone: 'danger',
      projectId: exception.projectId,
      city: 'Pune',
      service: 'False ceiling',
      vendorOrgId: null,
      milestone: 'Framing',
      due: '10 Oct 2026',
      amount: '₹1,50,000.00',
      issue: 'Cracks in the board',
      since: exception.since,
      age: '3d',
    });
  });

  it('maps a stalled invitation to a row, without a milestone (projects.md §13 S1)', () => {
    const stalled: ProjectException = {
      ...exception,
      kind: 'invitation_stalled',
      milestoneId: null,
      milestoneTitle: null,
      milestoneStatus: null,
      dueOn: null,
      amountPaise: null,
      issue: null,
      invitations: { waiting: 2, declined: 1 },
    };
    expect(exceptionRow(stalled, NOW)).toMatchObject({
      id: `invitation_stalled:${exception.projectId}`,
      kindLabel: 'Invitations stalled',
      milestone: '2 vendors not answering, 1 declined',
      due: '—',
      amount: '—',
      issue: null,
    });
    expect(invitationsLine({ waiting: 1, declined: 0 })).toBe('1 vendor not answering');
    expect(invitationsLine({ waiting: 0, declined: 3 })).toBe('No vendor left invited, 3 declined');
  });

  it('has a view for every kind, and one for all', () => {
    expect(EXCEPTION_VIEWS[0]?.kinds).toHaveLength(4);
    expect(EXCEPTION_VIEWS.map((v) => v.key)).toEqual([
      'all',
      'issue',
      'overdue',
      'release',
      'invitations',
    ]);
  });

  it('maps a late order to a row', () => {
    const order = {
      id: `mto_${'4'.repeat(26)}`,
      projectId: exception.projectId,
      seller: { orgId: 'org_x', name: 'Cement Co' },
      city: 'Pune',
      pincode: '411001',
      status: 'confirmed',
      promisedDate: '2026-10-14',
      money: { amountPaise: '250000' },
    } as unknown as OpsOrder;
    expect(lateOrderRow(order)).toEqual({
      id: order.id,
      projectId: exception.projectId,
      seller: 'Cement Co',
      place: 'Pune 411001',
      status: 'Confirmed by the seller',
      promised: '14 Oct 2026',
      amount: '₹2,500.00',
    });
    expect(lateOrderRow({ ...order, promisedDate: null }).promised).toBe('—');
  });

  it('puts milestone states in words, and an unknown one as itself', () => {
    expect(milestoneStatus('issue')).toEqual({ label: 'Issue raised', tone: 'danger' });
    expect(milestoneStatus('new_state')).toEqual({ label: 'new_state', tone: 'neutral' });
    expect(serviceName('wall-painting')).toBe('Wall painting');
  });

  it('reads the project again only while a milestone’s money is moving by itself (FI-07)', () => {
    const moving = Object.keys(MILESTONE_STATUS).filter((status) => milestoneInFlight({ status }));
    expect(moving).toEqual(['approved', 'settling', 'refunding']);
  });
});

describe('the request’s photos at the inspection', () => {
  it('serves each through Ops’ file route, numbered, leaving out what is not a media id', () => {
    const [a, b] = [`med_${'A'.repeat(26)}`, `med_${'B'.repeat(26)}`];
    expect(requestPhotos([a, 'med_bad', b])).toEqual([
      { id: a, src: `/files/${a}`, alt: "The customer's photo 1 of 2" },
      { id: b, src: `/files/${b}`, alt: "The customer's photo 2 of 2" },
    ]);
    expect(requestPhotos([])).toEqual([]);
  });
});

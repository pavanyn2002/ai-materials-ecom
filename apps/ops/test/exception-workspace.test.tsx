// The order exception workspace in Ops (supplier-fulfilment.md F7 to F10; ops-order-operations.md,
// FS-01): the queue's filters from the URL, the steps each staff member may take, the deadline in
// force, the history in words, the step forms read into core-api's bodies, the parts as they
// render, and the actions calling core-api as the staff member and coming back with a notice or
// the refusal's code.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExceptionDetail } from '../src/lib/exception-workspace';

const api = { GET: vi.fn(), POST: vi.fn() };
const viewer = { permissions: ['commerce:read', 'commerce:manage'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
  // The dialogs' enhancer runs in the browser; rendering on the server only reads it.
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_me',
    displayName: null,
    roles: ['ops'],
    permissions: viewer.permissions,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const lib = await import('../src/lib/exception-workspace');
const parts = await import('../src/components/exception-workspace');
const actions = await import('../src/app/(shell)/marketplace/exceptions/[id]/actions');

const ID = 'oex_01M4T000000000000000000001';

const exception = (over: Partial<ExceptionDetail> = {}): ExceptionDetail => ({
  id: ID,
  orderId: 'mto_01M4T000000000000000000001',
  checkoutId: 'chk_01M4T000000000000000000001',
  sellerOrgId: 'org_01M4T000000000000000000001',
  sellerName: 'Shree Tiles',
  customerId: 'usr_buyer',
  orderStatus: 'dispatched',
  promisedDate: '2026-11-20',
  kind: 'delivery_failed',
  occurrence: 1,
  source: 'derived',
  status: 'open',
  since: '2026-11-25T04:00:00.000Z',
  openedAt: '2026-11-25T04:00:00.000Z',
  shipmentId: null,
  note: 'Site locked, nobody answered',
  ownerId: null,
  assignedAt: null,
  nextStep: 'call_buyer',
  nextStepNote: null,
  nextStepDue: null,
  respondedAt: null,
  respondBy: '2026-11-25T08:00:00.000Z',
  resolveBy: '2026-11-27T04:00:00.000Z',
  escalationLevel: 0,
  escalatedAt: null,
  escalationReason: null,
  buyerNotified: true,
  noticeFailedAt: null,
  resolution: null,
  evidence: null,
  resolvedBy: null,
  resolvedAt: null,
  sellerFaults: 1,
  sellerReviewSuggested: false,
  actions: [
    {
      seq: 1,
      action: 'opened',
      actorType: 'system',
      actorId: null,
      detail: {},
      at: '2026-11-25T04:00:00.000Z',
    },
  ],
  ...over,
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};

describe('the queue’s filters (F7)', () => {
  it('shows open ones by default and drops anything malformed', () => {
    expect(lib.exceptionQuery({})).toEqual({ status: 'open' });
    expect(lib.exceptionQuery({ status: 'all' })).toEqual({});
    expect(
      lib.exceptionQuery({
        status: 'resolved',
        owner: 'mine',
        escalated: 'true',
        kind: 'refund_failed',
      }),
    ).toEqual({ status: 'resolved', owner: 'mine', escalated: 'true', kind: 'refund_failed' });
    expect(
      lib.exceptionQuery({ status: 'x', owner: 'theirs', escalated: 'yes', kind: 'toString' }),
    ).toEqual({});
    expect(lib.isFiltered({})).toBe(false);
    expect(lib.isFiltered({ status: 'open' })).toBe(false);
    expect(lib.isFiltered({ status: 'all' })).toBe(true);
    expect(lib.isFiltered({ kind: 'late' })).toBe(true);
  });

  it('offers every kind, next step and staff resolution in words', () => {
    expect(lib.optionsOf(lib.EXCEPTION_KIND_LABEL)).toHaveLength(19);
    expect(lib.optionsOf(lib.RESOLUTION_LABEL).map((o) => o.value)).not.toContain('cleared');
    expect(lib.resolutionWords('cleared')).toBe('Cleared by itself');
    expect(lib.resolutionWords('date_agreed')).toBe('A new date agreed');
  });
});

describe('the steps (F8, F9)', () => {
  it('lets its owner answer, resolve and hand on; anyone else take or give', () => {
    expect(lib.exceptionSteps({ status: 'open', ownerId: null }, 'usr_me', true)).toEqual([
      'take',
      'assign',
    ]);
    expect(lib.exceptionSteps({ status: 'open', ownerId: 'usr_me' }, 'usr_me', true)).toEqual([
      'respond',
      'resolve',
      'assign',
    ]);
    expect(lib.exceptionSteps({ status: 'open', ownerId: 'usr_x' }, 'usr_me', true)).toEqual([
      'take',
      'assign',
    ]);
    expect(lib.exceptionSteps({ status: 'open', ownerId: null }, 'usr_me', false)).toEqual([]);
    expect(lib.exceptionSteps({ status: 'resolved', ownerId: 'usr_me' }, 'usr_me', true)).toEqual(
      [],
    );
  });

  it('names the owner', () => {
    expect(lib.ownerWords(null, 'usr_me')).toBe('Nobody yet');
    expect(lib.ownerWords('usr_me', 'usr_me')).toBe('You');
    expect(lib.ownerWords('usr_x', 'usr_me', new Map([['usr_x', 'Asha']]))).toBe('Asha');
    expect(lib.ownerWords('usr_y', 'usr_me')).toBe('usr_y');
  });

  it('holds the answer’s deadline until answered, then the resolve’s', () => {
    const e = exception();
    expect(lib.deadlineOf(e, new Date('2026-11-25T05:00:00Z'))).toEqual({
      what: 'answer',
      due: e.respondBy,
      state: 'on_track',
    });
    expect(lib.deadlineOf(e, new Date('2026-11-25T07:30:00Z'))?.state).toBe('at_risk');
    expect(lib.deadlineOf(e, new Date('2026-11-25T09:00:00Z'))?.state).toBe('breached');
    const answered = exception({ respondedAt: '2026-11-25T05:00:00.000Z' });
    expect(lib.deadlineOf(answered, new Date('2026-11-25T09:00:00Z'))).toMatchObject({
      what: 'resolve',
      state: 'on_track',
    });
    expect(lib.deadlineOf(exception({ status: 'resolved' }), new Date())).toBeNull();
  });

  it('says why it escalated', () => {
    expect(lib.escalationWords(exception())).toBeNull();
    expect(
      lib.escalationWords(exception({ escalationLevel: 1, escalationReason: 'no_response' })),
    ).toBe('Escalated (level 1): its owner did not answer in time.');
  });

  it('tells the history in words', () => {
    const at = '2026-11-25T05:00:00.000Z';
    const entry = (action: ExceptionDetail['actions'][number]['action'], detail = {}) => ({
      seq: 2,
      action,
      actorType: 'staff' as const,
      actorId: 'usr_me',
      detail,
      at,
    });
    expect(lib.historyWords(entry('assigned', { to: 'usr_me' }), 'usr_me')).toBe(
      'Taken on: now yours.',
    );
    expect(
      lib.historyWords(entry('reassigned', { to: 'usr_x', reason: 'Shift ended' }), 'usr_me'),
    ).toBe('Changed hands: now usr_x, because “Shift ended”.');
    expect(lib.historyWords(entry('responded', { nextStep: 'call_seller' }), 'usr_me')).toBe(
      'Answered: next, call the seller.',
    );
    expect(lib.historyWords(entry('responded', { nextStep: 'bogus' }), 'usr_me')).toBe('Answered.');
    expect(lib.historyWords(entry('resolved', { resolution: 'cleared' }), 'usr_me')).toBe(
      'Resolved: cleared by itself.',
    );
    expect(lib.historyWords(entry('resolved', { resolution: 'delivered' }), 'usr_me')).toBe(
      'Resolved: delivered.',
    );
    expect(lib.historyWords(entry('resolved'), 'usr_me')).toBe('Resolved.');
    expect(lib.historyWords(entry('escalated'), 'usr_me')).toBe('Escalated.');
    expect(lib.actorWords({ actorType: 'system', actorId: null }, 'usr_me')).toBe('The system');
    expect(lib.actorWords({ actorType: 'staff', actorId: 'usr_me' }, 'usr_me')).toBe('You');
    expect(lib.actorWords({ actorType: 'staff', actorId: null }, 'usr_me')).toBe('Someone');
    // By name where the page could read one (FI-15), else the id as before.
    const names = new Map([['usr_x', 'Asha']]);
    expect(lib.actorWords({ actorType: 'staff', actorId: 'usr_x' }, 'usr_me', names)).toBe('Asha');
    expect(lib.actorWords({ actorType: 'staff', actorId: 'usr_y' }, 'usr_me', names)).toBe('usr_y');
  });
});

describe('the step forms', () => {
  it('reads a take with or without its reason', () => {
    expect(lib.readTake(form({}))).toEqual({ ok: true, body: {} });
    expect(lib.readTake(form({ reason: '  Owner is away  ' }))).toEqual({
      ok: true,
      body: { reason: 'Owner is away' },
    });
    expect(lib.readTake(form({ reason: 'no' }))).toEqual({ ok: false, error: 'reason' });
  });

  it('reads an assignment to a staff member’s id', () => {
    expect(lib.readAssign(form({ ownerId: 'usr_abc' }))).toEqual({
      ok: true,
      body: { ownerId: 'usr_abc' },
    });
    expect(lib.readAssign(form({ ownerId: 'org_abc' }))).toEqual({
      ok: false,
      error: 'exception_owner',
    });
    expect(lib.readAssign(form({ ownerId: 'usr_abc', reason: 'x' }))).toEqual({
      ok: false,
      error: 'reason',
    });
  });

  it('reads an answer with its due time in India', () => {
    expect(lib.readRespond(form({ nextStep: 'call_seller', note: 'Calling at 10' }))).toEqual({
      ok: true,
      body: { nextStep: 'call_seller', note: 'Calling at 10' },
    });
    expect(
      lib.readRespond(
        form({ nextStep: 'confirm_new_date', note: 'Agreed', dueAt: '2026-11-26T10:30' }),
      ),
    ).toEqual({
      ok: true,
      body: { nextStep: 'confirm_new_date', note: 'Agreed', dueAt: '2026-11-26T05:00:00.000Z' },
    });
    expect(lib.readRespond(form({ nextStep: 'nap', note: 'Agreed' }))).toEqual({
      ok: false,
      error: 'NEXT_STEP_INVALID',
    });
    expect(lib.readRespond(form({ nextStep: 'other', note: 'x' }))).toEqual({
      ok: false,
      error: 'NOTE_INVALID',
    });
    expect(lib.readRespond(form({ nextStep: 'other', note: 'Agreed', dueAt: 'soon' }))).toEqual({
      ok: false,
      error: 'DUE_INVALID',
    });
  });

  it('reads a resolution with its evidence', () => {
    expect(
      lib.readResolve(form({ resolution: 'delivered', evidence: 'Carrier POD signed by Kiran' })),
    ).toEqual({
      ok: true,
      body: { resolution: 'delivered', evidence: 'Carrier POD signed by Kiran' },
    });
    expect(lib.readResolve(form({ resolution: 'cleared', evidence: 'x'.repeat(20) }))).toEqual({
      ok: false,
      error: 'RESOLUTION_INVALID',
    });
    expect(lib.readResolve(form({ resolution: 'other', evidence: 'short' }))).toEqual({
      ok: false,
      error: 'EVIDENCE_REQUIRED',
    });
  });
});

describe('the parts', () => {
  const now = new Date('2026-11-25T05:00:00Z');
  const noop = async () => {};

  it('lists the queue with each kind, order, owner, step and deadline, or why it is empty', () => {
    const html = renderToStaticMarkup(
      <parts.ExceptionQueue rows={[exception()]} me="usr_me" now={now} filtered={false} />,
    );
    expect(html).toContain('Delivery failed');
    expect(html).toContain(`/marketplace/exceptions/${ID}`);
    expect(html).toContain('Shree Tiles');
    expect(html).toContain('Nobody yet');
    expect(html).toContain('Call the buyer');
    expect(html).toContain('Answer by');
    expect(
      renderToStaticMarkup(
        <parts.ExceptionQueue rows={[]} me="usr_me" now={now} filtered={true} />,
      ),
    ).toContain('None match');
  });

  it('shows the record, its history and how it closed', () => {
    const resolved = exception({
      status: 'resolved',
      resolution: 'redelivery_arranged',
      evidence: 'Carrier rebooked for 27 Nov',
      resolvedAt: '2026-11-25T06:00:00.000Z',
      escalationLevel: 1,
      escalationReason: 'unassigned',
    });
    const html = renderToStaticMarkup(<parts.ExceptionRecord e={resolved} me="usr_me" now={now} />);
    expect(html).toContain('Redelivery arranged');
    expect(html).toContain('Carrier rebooked for 27 Nov');
    expect(html).toContain('nobody took it in time');
    expect(renderToStaticMarkup(<parts.ExceptionHistory e={resolved} me="usr_me" />)).toContain(
      'Opened.',
    );
  });

  it('asks a reason to take one over, and names the step forms’ fields', () => {
    expect(renderToStaticMarkup(<parts.TakeForm e={exception()} action={noop} />)).not.toContain(
      'name="reason"',
    );
    const owned = exception({ ownerId: 'usr_x' });
    expect(renderToStaticMarkup(<parts.TakeForm e={owned} action={noop} />)).toContain(
      'Take it over',
    );
    const assign = renderToStaticMarkup(
      <parts.AssignDialog e={owned} action={noop} closeHref="/x" staff={[]} />,
    );
    expect(assign).toContain('name="ownerId"');
    expect(assign).toContain('usr_…');
    const picked = renderToStaticMarkup(
      <parts.AssignDialog
        e={exception()}
        action={noop}
        closeHref="/x"
        staff={[{ value: 'usr_x', label: 'Asha' }]}
      />,
    );
    expect(picked).toContain('Asha');
    expect(
      renderToStaticMarkup(<parts.RespondDialog e={exception()} action={noop} closeHref="/x" />),
    ).toContain('name="dueAt"');
    expect(
      renderToStaticMarkup(<parts.ResolveDialog e={exception()} action={noop} closeHref="/x" />),
    ).toContain('name="evidence"');
  });
});

describe('the actions', () => {
  beforeEach(() => {
    api.POST.mockReset();
    viewer.permissions = ['commerce:read', 'commerce:manage'];
  });

  const run = async (action: (f: FormData) => Promise<void>, values: Record<string, string>) => {
    try {
      await action(form(values));
    } catch (error) {
      return (error as Error).message;
    }
    return 'no redirect';
  };

  it('takes, answers and resolves as the staff member and comes back with the notice', async () => {
    api.POST.mockResolvedValue({ data: {}, error: undefined });
    expect(await run(actions.takeException, { exceptionId: ID })).toBe(
      `redirect:/marketplace/exceptions/${ID}?notice=exception_taken`,
    );
    expect(api.POST).toHaveBeenLastCalledWith('/admin/order-exceptions/{id}/take', {
      params: { path: { id: ID } },
      body: {},
    });
    expect(
      await run(actions.respondException, {
        exceptionId: ID,
        nextStep: 'call_seller',
        note: 'Calling now',
      }),
    ).toContain('notice=exception_responded');
    expect(
      await run(actions.resolveException, {
        exceptionId: ID,
        resolution: 'delivered',
        evidence: 'Delivered on the second try',
      }),
    ).toContain('notice=exception_resolved');
    expect(
      await run(actions.assignException, { exceptionId: ID, ownerId: 'usr_x', reason: 'Leave' }),
    ).toContain('notice=exception_assigned');
  });

  it('comes back with core-api’s refusal, a bad form’s code, or no permission', async () => {
    api.POST.mockResolvedValue({
      data: undefined,
      error: { error: { code: 'NOT_EXCEPTION_OWNER' } },
    });
    expect(
      await run(actions.respondException, {
        exceptionId: ID,
        nextStep: 'call_seller',
        note: 'Calling now',
      }),
    ).toContain('error=NOT_EXCEPTION_OWNER');
    expect(await run(actions.resolveException, { exceptionId: ID, resolution: 'x' })).toContain(
      'error=RESOLUTION_INVALID',
    );
    expect(await run(actions.takeException, { exceptionId: 'bad' })).toBe(
      'redirect:/marketplace/exceptions',
    );
    viewer.permissions = ['commerce:read'];
    expect(await run(actions.takeException, { exceptionId: ID })).toContain('error=forbidden');
  });
});

// The aftersales queue in Ops (docs/design/warranties.md §3, §4, W4; R2-41): the filter from the
// URL and as core-api takes it, which deadline is missed, which steps a request shows in its state
// and to whom, the forms' inputs, and the actions' permission check.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestActions, StaffRequest } from '../src/lib/aftersales';

const ULID = '0'.repeat(26);
const ID = `srq_${ULID}`;
const ME = `usr_${'1'.repeat(26)}`;
const api = { GET: vi.fn(), POST: vi.fn() };
const permissions = { list: ['aftersales:read', 'aftersales:manage'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 'tok',
    userId: ME,
    displayName: null,
    roles: ['ops'],
    permissions: permissions.list,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const {
  actionsFor,
  assigneeLabel,
  deadlinesOf,
  filterHref,
  filterQuery,
  isFiltered,
  parseFilter,
  quantityOf,
  resolutionOf,
  startOf,
} = await import('../src/lib/aftersales');
const { assignRequest, bookRevisit, closeRequest, overrideDecline } =
  await import('../src/app/(shell)/aftersales/[id]/actions');
const { RequestSteps } = await import('../src/app/(shell)/aftersales/[id]/steps');
const { errorText, noticeText } = await import('../src/lib/messages');
const { MODULES } = await import('../src/modules');

const NOW = new Date('2026-10-23T12:00:00.000Z');
const H = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * H).toISOString();

const request = (over: Partial<StaffRequest> = {}): StaffRequest => ({
  id: ID,
  warrantyId: `wty_${ULID}`,
  title: 'Bathroom waterproofing',
  warrantyKind: 'service',
  route: 'vendor',
  status: 'open',
  visitStartsAt: null,
  respondBy: at(12),
  resolveBy: at(156),
  createdAt: at(-12),
  updatedAt: at(-12),
  partyName: 'Acme Waterproofing',
  description: 'Damp patch again.',
  photos: [],
  visitedAt: null,
  proofPhotos: [],
  returnStatus: null,
  quickJobId: null,
  jobStatus: null,
  declineReason: null,
  resolution: null,
  resolvedAt: null,
  version: 1,
  site: null,
  orderId: null,
  lineNo: null,
  orderedQuantity: null,
  returnId: null,
  customerId: `usr_${ULID}`,
  partyOrgId: `org_${ULID}`,
  level: 0,
  respondedAt: null,
  respondBreachedAt: null,
  resolveBreachedAt: null,
  assigneeId: null,
  tickets: [],
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  permissions.list = ['aftersales:read', 'aftersales:manage'];
});

describe('the queue’s filter', () => {
  it('reads only known values from the URL and passes them to core-api', () => {
    const filter = parseFilter({ status: 'declined', route: 'seller', breached: 'true' });
    expect(filter).toEqual({ status: 'declined', route: 'seller', breached: true });
    expect(filterQuery(filter)).toEqual({ status: 'declined', route: 'seller', breached: 'true' });
    expect(filterHref(filter)).toBe('/aftersales?status=declined&route=seller&breached=true');
    expect(isFiltered(filter)).toBe(true);
  });

  it('leaves out anything else, so core-api lists every live request', () => {
    const filter = parseFilter({ status: 'lost', route: '<x>', breached: 'yes' });
    expect(filter).toEqual({ status: undefined, route: undefined, breached: false });
    expect(filterQuery(filter)).toEqual({});
    expect(filterHref(filter)).toBe('/aftersales');
    expect(isFiltered(filter)).toBe(false);
  });
});

describe('deadlines', () => {
  it('marks the response missed until someone answered, and the resolution until done', () => {
    const late = request({ respondBy: at(-5), resolveBy: at(-72) });
    expect(deadlinesOf(late, NOW).map((d) => [d.which, d.over])).toEqual([
      ['respond', '5h over'],
      ['resolve', '3d over'],
    ]);
    // Answered (the queue's rows: it left `open`); the detail passes respondedAt.
    expect(deadlinesOf({ ...late, status: 'in_progress' }, NOW)[0]!.over).toBeNull();
    expect(deadlinesOf(late, NOW, true)[0]!.over).toBeNull();
    expect(deadlinesOf({ ...late, status: 'done' }, NOW)[1]!.over).toBeNull();
  });

  it('marks nothing once a request ended, and a paid request has none', () => {
    const ended = request({ status: 'closed', respondBy: at(-5), resolveBy: at(-1) });
    expect(deadlinesOf(ended, NOW).every((d) => d.over === null)).toBe(true);
    expect(deadlinesOf(request({ respondBy: at(2), resolveBy: at(100) }), NOW)[0]!.over).toBeNull();
    expect(deadlinesOf(request({ route: 'paid', respondBy: null, resolveBy: null }), NOW)).toEqual(
      [],
    );
  });

  it('names the holder', () => {
    expect(assigneeLabel(null, ME)).toBe('Unassigned');
    expect(assigneeLabel(ME, ME)).toBe('You');
    expect(assigneeLabel('usr_other', ME)).toBe('usr_other');
  });
});

describe('the steps a request shows', () => {
  const shown = (a: RequestActions) =>
    (Object.keys(a) as (keyof RequestActions)[]).filter((k) => a[k]);

  it('books a revisit only on an open vendor claim', () => {
    expect(shown(actionsFor(request(), true, ME))).toEqual(['assign', 'visit', 'close']);
    expect(shown(actionsFor(request({ status: 'in_progress' }), true, ME))).toEqual([
      'assign',
      'close',
    ]);
  });

  it('overrides only a seller’s declined claim', () => {
    const declined = request({ route: 'seller', status: 'declined', warrantyKind: 'product' });
    expect(shown(actionsFor(declined, true, ME))).toEqual(['assign', 'override', 'close']);
    expect(shown(actionsFor({ ...declined, status: 'open' }, true, ME))).toEqual([
      'assign',
      'close',
    ]);
  });

  it('offers nothing once ended, nothing without aftersales:manage, no take when already yours', () => {
    for (const status of ['resolved', 'closed', 'withdrawn'] as const) {
      expect(shown(actionsFor(request({ status }), true, ME))).toEqual([]);
    }
    expect(shown(actionsFor(request(), false, ME))).toEqual([]);
    expect(shown(actionsFor(request({ assigneeId: ME }), true, ME))).toEqual(['visit', 'close']);
  });

  it('renders the free times to pick, or why there are none', () => {
    const actions = actionsFor(request(), true, ME);
    const html = (slots: Parameters<typeof RequestSteps>[0]['slots']) =>
      renderToStaticMarkup(
        <RequestSteps requestId={ID} actions={actions} slots={slots} orderedQuantity={null} />,
      );
    const offered = html({ calendar: true, starts: [at(30)] });
    expect(offered).toContain('Take it');
    expect(offered).toContain(`value="${at(30)}"`);
    expect(offered).toContain('Close request');
    expect(offered).not.toContain('Override');
    expect(html({ calendar: false, starts: [] })).toContain('keeps no calendar');
    expect(html({ calendar: true, starts: [] })).toContain('no free time');
    expect(html({ error: 'NOT_A_REVISIT' })).toContain('warranty still in force');
  });

  it('renders the override with the delivered quantity as its bound', () => {
    const declined = request({ route: 'seller', status: 'declined', assigneeId: ME });
    const html = renderToStaticMarkup(
      <RequestSteps
        requestId={ID}
        actions={actionsFor(declined, true, ME)}
        slots={null}
        orderedQuantity={4}
      />,
    );
    expect(html).toContain('4 delivered');
    expect(html).toContain('max="4"');
    expect(html).not.toContain('Take it');
    expect(html).not.toContain('Book revisit');
  });
});

describe('the forms’ inputs', () => {
  it('takes a resolution of 3 to 2,000 characters', () => {
    expect(resolutionOf('  Replaced under goodwill.  ')).toBe('Replaced under goodwill.');
    expect(resolutionOf('ok')).toBeNull();
    expect(resolutionOf('x'.repeat(2001))).toBeNull();
    expect(resolutionOf(null)).toBeNull();
  });

  it('takes a blank quantity as the whole line, else 1 to 100,000', () => {
    expect(quantityOf('')).toEqual({ ok: true, quantity: undefined });
    expect(quantityOf('3')).toEqual({ ok: true, quantity: 3 });
    expect(quantityOf('0')).toEqual({ ok: false });
    expect(quantityOf('2.5')).toEqual({ ok: false });
    expect(quantityOf('100001')).toEqual({ ok: false });
  });

  it('takes a start only as an ISO instant', () => {
    expect(startOf('2026-10-24T04:30:00.000Z')).toBe('2026-10-24T04:30:00.000Z');
    expect(startOf('2026-10-24 10:00')).toBeNull();
    expect(startOf(null)).toBeNull();
  });
});

describe('the steps’ actions', () => {
  it('refuses a staff member without aftersales:manage before calling core-api', async () => {
    permissions.list = ['aftersales:read'];
    await expect(assignRequest(form({ requestId: ID }))).rejects.toThrow(
      `redirect:/aftersales/${ID}?error=aftersales_forbidden`,
    );
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('sends each step to core-api and comes back with its notice or refusal', async () => {
    api.POST.mockResolvedValue({ data: {}, error: undefined });
    await expect(assignRequest(form({ requestId: ID }))).rejects.toThrow('notice=request_assigned');
    await expect(
      bookRevisit(form({ requestId: ID, startsAt: '2026-10-24T04:30:00.000Z' })),
    ).rejects.toThrow('notice=request_visit_booked');
    expect(api.POST).toHaveBeenLastCalledWith('/admin/aftersales/requests/{id}/visit', {
      params: { path: { id: ID } },
      body: { startsAt: '2026-10-24T04:30:00.000Z' },
    });
    await expect(overrideDecline(form({ requestId: ID, quantity: '' }))).rejects.toThrow(
      'notice=request_overridden',
    );
    expect(api.POST).toHaveBeenLastCalledWith('/admin/aftersales/requests/{id}/override', {
      params: { path: { id: ID } },
      body: {},
    });
    api.POST.mockResolvedValue({ data: undefined, error: { error: { code: 'REQUEST_STATE' } } });
    await expect(closeRequest(form({ requestId: ID, resolution: 'Vendor gone.' }))).rejects.toThrow(
      'error=REQUEST_STATE',
    );
  });

  it('refuses bad input without calling core-api', async () => {
    await expect(bookRevisit(form({ requestId: ID, startsAt: 'soon' }))).rejects.toThrow(
      'error=aftersales_start',
    );
    await expect(overrideDecline(form({ requestId: ID, quantity: '-1' }))).rejects.toThrow(
      'error=aftersales_quantity',
    );
    await expect(closeRequest(form({ requestId: ID, resolution: 'no' }))).rejects.toThrow(
      'error=aftersales_resolution',
    );
    await expect(closeRequest(form({ requestId: 'srq_bad' }))).rejects.toThrow(
      'redirect:/aftersales',
    );
    expect(api.POST).not.toHaveBeenCalled();
  });
});

describe('words and navigation', () => {
  it('puts the refusals and notices in words, and lists Aftersales for readers', () => {
    expect(errorText('NO_CALENDAR')).toMatch(/no calendar/);
    expect(errorText('WARRANTY_RETURN_UNAVAILABLE')).toMatch(/cannot be opened/);
    expect(noticeText('request_closed')).toMatch(/resolution/);
    expect(MODULES.find((m) => m.key === 'aftersales')).toMatchObject({
      href: '/aftersales',
      permission: 'aftersales:read',
    });
  });
});

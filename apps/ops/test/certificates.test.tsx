// Test certificates in Ops (material-proof.md §4, §10 Q5; FG-11): the queue's view read from the
// URL (mismatches unless another standing is named) and its links; a check in words naming who by
// kind only; never "verified" or "genuine" (P8); the queue page and an order's card (read only with
// `commerce:read`, only an https file link). The session and core-api are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderCertificates, QueueRow } from '../src/lib/certificates';

const api = { GET: vi.fn() };
const permissions = { list: ['commerce:read'] };
const staff = () => ({
  token: 'tok',
  userId: 'usr_1',
  displayName: null,
  roles: ['ops'],
  permissions: permissions.list,
});

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => staff(),
  can: (s: { permissions: string[] }, p: string) => s.permissions.includes(p),
}));

const lib = await import('../src/lib/certificates');
const { MODULES } = await import('../src/modules');
const { default: QueuePage } = await import('../src/app/(shell)/marketplace/certificates/page');
const { CertificatesCard } = await import('../src/components/certificates-card');

const CERT = 'mtc_0123456789ABCDEFGHJKMNPQRS';
const ORDER = 'mto_0123456789ABCDEFGHJKMNPQRS';
const mismatch = {
  outcome: 'mismatch' as const,
  batchSeen: 'HT-77',
  documentSeen: true,
  markingSeen: false,
  note: 'Another heat number on the bars.',
  checkerKind: 'customer' as const,
  checkedAt: '2026-11-26T06:00:00.000Z',
};
const row = (over: Partial<QueueRow> = {}): QueueRow => ({
  id: CERT,
  orderId: ORDER,
  sellerOrgId: 'org_0123456789ABCDEFGHJKMNPQRS',
  lineNos: [1, 2],
  kind: 'mill_test',
  issuer: 'JSW Steel',
  number: 'MTC/0912',
  batch: 'HT-4471',
  attachedAt: '2026-11-25T06:00:00.000Z',
  standing: 'mismatch',
  withdrawn: null,
  latestCheck: mismatch,
  ...over,
});
const orderView = (url: string | null): OrderCertificates => ({
  orderId: ORDER,
  status: 'delivered',
  enabled: true,
  lines: [],
  certificates: [
    {
      id: CERT,
      lineNos: [1],
      kind: 'cement_test',
      issuer: 'UltraTech',
      number: 'CT/1',
      batch: 'WK-44',
      issuedOn: null,
      file: { status: 'ready', url },
      attachedAt: '2026-11-25T06:00:00.000Z',
      standing: 'mismatch',
      withdrawn: null,
      checks: [{ id: 'mcc_1', byYou: false, ...mismatch }],
    },
  ],
  mayAttach: false,
  mayCheck: false,
});

beforeEach(() => {
  api.GET.mockReset();
  permissions.list = ['commerce:read'];
});

describe('the rules', () => {
  it('reads the view, mismatches first, and keeps it in its links', () => {
    expect(lib.standingOf(undefined)).toBe('mismatch');
    expect(lib.standingOf('unchecked')).toBe('unchecked');
    expect(lib.standingOf('verified')).toBe('mismatch');
    expect(lib.queueHref('matches', CERT)).toBe(
      `/marketplace/certificates?standing=matches&before=${CERT}`,
    );
    expect(lib.queueHref('withdrawn', 'mtc_bad')).toBe(
      '/marketplace/certificates?standing=withdrawn',
    );
    expect(lib.tabs().map((t) => t.key)).toEqual(['mismatch', 'unchecked', 'matches', 'withdrawn']);
    expect(lib.orderPage(ORDER)).toBe(`/queues/materials-orders/${ORDER}`);
  });

  it('says a check by who it was, never their name, and what they saw', () => {
    expect(lib.checkLine(mismatch)).toBe(
      'The customer saw batch HT-77 on the goods, the document: “Another heat number on the bars.”',
    );
    expect(
      lib.checkLine({
        checkerKind: 'business',
        batchSeen: null,
        documentSeen: false,
        markingSeen: true,
        note: null,
      }),
    ).toBe('The buying business saw the brand or ISI marking.');
    expect(
      lib.checkLine({
        checkerKind: 'customer',
        batchSeen: null,
        documentSeen: false,
        markingSeen: false,
        note: null,
      }),
    ).toBe('The customer read no batch and saw no document.');
    expect(lib.linesText([3])).toBe('Line 3');
    expect(lib.linesText([1, 2])).toBe('Lines 1, 2');
  });

  it('never says the platform verified anything (P8)', () => {
    const words = [
      ...Object.values(lib.STANDING).map((s) => s.text),
      ...Object.values(lib.KIND),
    ].join(' ');
    expect(words).not.toMatch(/verified|genuine|certified by/i);
    expect(MODULES.find((m) => m.key === 'certificates')).toMatchObject({
      href: '/marketplace/certificates',
      permission: 'commerce:read',
    });
  });
});

describe('the queue', () => {
  it('lists mismatches by default, each linking to its order', async () => {
    api.GET.mockResolvedValue({ data: { certificates: [row()], next: CERT } });
    const html = renderToStaticMarkup(await QueuePage({ searchParams: Promise.resolve({}) }));
    expect(api.GET).toHaveBeenCalledWith('/admin/commerce/certificates', {
      params: { query: { standing: 'mismatch' } },
    });
    expect(html).toContain('Mismatch reported');
    expect(html).toContain(`href="/queues/materials-orders/${ORDER}"`);
    expect(html).toContain('Another heat number on the bars.');
    expect(html).toContain('Older');
    expect(html).not.toMatch(/verified|genuine/i);
    expect(html).not.toContain('<form');
  });

  it('pages and filters, shows a withdrawal, and says when empty or down', async () => {
    api.GET.mockResolvedValue({
      data: {
        certificates: [
          row({
            standing: 'withdrawn',
            latestCheck: null,
            withdrawn: { at: '2026-11-25T07:00:00.000Z', reason: 'Wrong heat number typed.' },
          }),
        ],
        next: null,
      },
    });
    const html = renderToStaticMarkup(
      await QueuePage({ searchParams: Promise.resolve({ standing: 'withdrawn', before: CERT }) }),
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/commerce/certificates', {
      params: { query: { standing: 'withdrawn', before: CERT } },
    });
    expect(html).toContain('Wrong heat number typed.');
    expect(html).toContain('Newest');
    api.GET.mockResolvedValue({ data: { certificates: [], next: null } });
    expect(renderToStaticMarkup(await QueuePage({ searchParams: Promise.resolve({}) }))).toContain(
      'No certificate stands this way.',
    );
    api.GET.mockRejectedValue(new Error('down'));
    expect(renderToStaticMarkup(await QueuePage({ searchParams: Promise.resolve({}) }))).toContain(
      'It did not load',
    );
    permissions.list = [];
    await expect(QueuePage({ searchParams: Promise.resolve({}) })).rejects.toThrow('not found');
  });
});

describe('an order’s card', () => {
  it('shows each certificate, its checks and an https file link only', async () => {
    api.GET.mockResolvedValue({ data: orderView('https://media.example/f.pdf') });
    const html = renderToStaticMarkup(
      (await CertificatesCard({ staff: staff(), orderId: ORDER }))!,
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/commerce/orders/{id}/certificates', {
      params: { path: { id: ORDER } },
    });
    expect(html).toContain('Cement test certificate CT/1');
    expect(html).toContain('href="https://media.example/f.pdf"');
    expect(html).toContain('Mismatch. The customer saw batch HT-77');
    api.GET.mockResolvedValue({ data: orderView('javascript:alert(1)') });
    const unsafe = renderToStaticMarkup(
      (await CertificatesCard({ staff: staff(), orderId: ORDER }))!,
    );
    expect(unsafe).not.toContain('javascript:');
    expect(unsafe).toContain('The file is not available just now.');
  });

  it('shows nothing without certificates, on an outage or without the permission', async () => {
    api.GET.mockResolvedValue({ data: { ...orderView(null), certificates: [] } });
    expect(await CertificatesCard({ staff: staff(), orderId: ORDER })).toBeNull();
    api.GET.mockRejectedValue(new Error('down'));
    expect(await CertificatesCard({ staff: staff(), orderId: ORDER })).toBeNull();
    permissions.list = [];
    expect(await CertificatesCard({ staff: staff(), orderId: ORDER })).toBeNull();
  });
});
